// The meeting room: who is in it, call set-up between browsers, and everything the page shows. Audio and video go
// directly between the browsers; this server only passes the connection messages along.
import type { Server } from "node:http";
import type { Express, Request, Response } from "express";
import { randomUUID, timingSafeEqual, createHash } from "node:crypto";
import { join } from "node:path";
import { WebSocketServer, WebSocket } from "ws";
import express from "express";
import { ASSISTANT_ROOT, REPO_ROOT } from "../catalog.js";
import { listPending, resolveApproval, type PendingAction } from "../approvals.js";
import { audit } from "../audit.js";
import { Muster, currentPlan, type Stage } from "./brain.js";
import { asksToStop, isEcho, isSameSpeech } from "./hearing.js";
import { Bridge, isActive, keyOk, makeCall, parseCallLink, publicUrl, readEvent, setupProblem, type CallEvent } from "./external.js";
import { getClip, hasVoice, iceServers, synthesise } from "./services.js";
import { traceMatrix, traceView } from "./trace.js";
import { createMeeting, getMeeting, listMeetings, save, type Caller, type Line, type Meeting, type Task } from "./store.js";

const MAX_PEOPLE = 8; // every browser sends video to every other one, so larger rooms would strain home connections
const MAX_NOTES = 60_000;

// ---------- the team code ----------
const teamCode = () => process.env.MUSTER_TEAM_CODE ?? "";
const digest = (s: string) => createHash("sha256").update(s).digest();
const codeOk = (given: unknown) => !teamCode() || (typeof given === "string" && timingSafeEqual(digest(given), digest(teamCode())));
const closed = () => !teamCode() && process.env.NODE_ENV === "production";
const failures = new Map<string, { n: number; until: number }>();
/** True when this address has tried too many wrong codes. */
function locked(ip: string) { const f = failures.get(ip); return Boolean(f && f.until > Date.now() && f.n >= 20); }
function failed(ip: string) {
  const f = failures.get(ip);
  if (f && f.until > Date.now()) f.n++; else failures.set(ip, { n: 1, until: Date.now() + 10 * 60_000 });
  if (failures.size > 5000) failures.clear();
}

interface Person { id: string; name: string; team: boolean; ws: WebSocket; audio: boolean; video: boolean; screen: boolean; pass: string }
interface Msg { type: string; [k: string]: unknown }
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const send = (ws: WebSocket, msg: Msg) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); };

class Room implements Stage {
  people = new Map<string, Person>();
  waiting = new Map<string, Person>();
  passes = new Map<string, string>(); // guests already let in, so a dropped connection doesn't send them back to the lobby
  approvals = new Map<string, { action: PendingAction; taskId: number }>();
  muster: Muster;
  bridge?: Bridge;               // set when the meeting is a Teams or Google Meet call
  stages = new Set<WebSocket>(); // Muster's own pages inside that call
  private events: string[] = [];
  private spoken: { text: string; at: number }[] = [];
  private voice: Promise<void> = Promise.resolve();
  private hushes = 0;

  constructor(public m: Meeting) {
    this.muster = new Muster(this);
    if (m.external) this.bridge = new Bridge({ m, sync: () => this.sync(), note: t => void this.line("note", "", t), finish: by => this.finish(by) });
  }

  occupied() { return this.people.size > 0 || this.m.external?.status === "in"; }
  all(msg: Msg) { for (const p of this.people.values()) send(p.ws, msg); }
  /** Muster's pages in the outside call only need what they show and say. */
  stage(msg: Msg) { for (const ws of this.stages) send(ws, msg); }
  stageView() {
    const { title, listening, muster, thinking, plan, tasks, endedAt } = this.view();
    return { title, listening, muster, thinking, plan, tasks, endedAt, showing: this.m.external?.showing ?? null };
  }
  openStage(ws: WebSocket) {
    this.stages.add(ws);
    send(ws, { type: "welcome", state: this.stageView(), outputs: this.outputs() });
  }

  /** Every finished piece of work by task id. 0 is the traceability matrix. */
  outputs() { return { 0: traceMatrix(this.m), ...Object.fromEntries(this.m.tasks.map(t => [t.id, t.output])) }; }

  view() {
    const m = this.m, x = m.external;
    return {
      external: x ? { platform: x.platform, url: x.url, status: x.status, reason: x.reason, sharing: x.sharing, showing: x.showing, voice: hasVoice(), people: x.people.filter(p => p.here) } : null,
      id: m.id, title: m.title, notes: m.notes, createdAt: m.createdAt, endedAt: m.endedAt, listening: m.listening, summary: m.summary,
      muster: m.muster, site: m.site ?? null, thinking: this.muster.thinking, plan: currentPlan(m) ?? null,
      tasks: m.tasks.map(({ output: _output, items: _items, sessionId: _session, ...t }) => t), traces: traceView(m),
      people: [...this.people.values()].map(({ id, name, team, audio, video, screen }) => ({ id, name, team, audio, video, screen })),
      approvals: [...this.approvals.values()].map(({ action: a, taskId }) => ({ id: a.id, taskId, tool: a.tool.name, risk: a.tool.risk, input: JSON.stringify(a.input, null, 2).slice(0, 2000) })),
    };
  }
  sync() {
    const live = new Set(listPending().map(a => a.id));
    for (const id of this.approvals.keys()) if (!live.has(id)) this.approvals.delete(id);
    this.all({ type: "state", state: this.view() });
    this.stage({ type: "state", state: this.stageView() });
    for (const p of this.people.values()) if (p.team) send(p.ws, { type: "waiting", people: [...this.waiting.values()].map(w => ({ id: w.id, name: w.name })) });
  }

  line(kind: Line["kind"], who: string, text: string, team = false): Line {
    const l: Line = { id: this.m.nextId++, at: Date.now(), who, kind, team, text };
    this.m.lines.push(l);
    save(this.m);
    this.all({ type: "line", line: l });
    return l;
  }

  /** Everyone hears this, in the order it was said. */
  speak(who: string, text: string, taskId?: number) {
    this.spoken = [...this.spoken.filter(s => s.at > Date.now() - 45_000), { text, at: Date.now() }];
    if (!this.occupied()) return;
    const clip = who === "Muster" || this.m.external ? synthesise(text, who) : Promise.resolve(undefined), at = this.hushes;
    this.voice = this.voice.then(async () => { const audio = await clip; if (at !== this.hushes) return; this.all({ type: "speak", who, text, taskId, audio }); this.stage({ type: "speak", who, text, taskId, audio }); });
  }
  hush() { this.hushes++; this.all({ type: "hush" }); this.stage({ type: "hush" }); }
  sendOutput(t: Pick<Task, "id" | "output">) { const msg = { type: "output", taskId: t.id, output: t.output }; this.all(msg); this.stage(msg); }
  askApproval(action: PendingAction, t: Task) { this.approvals.set(action.id, { action, taskId: t.id }); this.sync(); }

  /** Two people never share a name in one meeting, so nobody can speak as someone else. */
  freeName(name: string, team: boolean) {
    const inRoom = new Set([...this.people.values()].map(p => p.name.toLowerCase()));
    const past = new Set(this.m.lines.filter(l => l.kind !== "note" && (l.team || !team)).map(l => l.who.toLowerCase()));
    const taken = (n: string) => inRoom.has(n) || n === "muster" || (!team && past.has(n)) || this.m.tasks.some(t => t.name.toLowerCase() === n);
    let free = name, n = 2;
    while (taken(free.toLowerCase())) free = `${name} (${n++})`;
    return free;
  }

  async admit(p: Person) {
    this.waiting.delete(p.id);
    const ice = await iceServers();
    if (p.ws.readyState !== WebSocket.OPEN) return void this.sync();
    if (this.people.size >= MAX_PEOPLE && !this.m.endedAt) { send(p.ws, { type: "refused", reason: `This meeting is full. Up to ${MAX_PEOPLE} people can join.` }); p.ws.close(); return; }
    p.name = this.passes.get(p.pass) ?? this.freeName(p.name, p.team);
    this.passes.set(p.pass, p.name);
    const others = this.m.external ? [] : [...this.people.keys()]; // in an outside call, people see and hear each other there
    this.people.set(p.id, p);
    send(p.ws, {
      type: "welcome", you: { id: p.id, name: p.name, team: p.team, pass: p.pass }, call: others, ice, state: this.view(),
      lines: this.m.lines, outputs: this.outputs(),
    });
    audit("meet.joined", { meeting: this.m.id, name: p.name, team: p.team });
    if (!this.m.endedAt) this.line("note", "", `${p.name} joined`);
    this.sync();
  }

  left(p: Person) {
    this.waiting.delete(p.id);
    if (this.people.delete(p.id)) {
      if (!this.m.endedAt) this.line("note", "", `${p.name} left`);
      this.all({ type: "left", id: p.id });
    }
    this.sync();
  }

  /** Who this is in the outside call. Two people there never share a name, or take a team member's. */
  caller(e: CallEvent): Caller {
    const x = this.m.external!, known = x.people.find(p => p.id === e.personId);
    if (known) { if (e.kind !== "went") known.here = true; return known; }
    const suffix = x.platform === "Microsoft Teams" ? "Teams" : "Meet";
    const taken = (n: string) => this.freeName(n, false) !== n || x.people.some(p => (p.here || p.team) && p.name.toLowerCase() === n.toLowerCase());
    let name = e.name, n = 2;
    if (taken(name)) name = `${e.name} (${suffix})`;
    while (taken(name)) name = `${e.name} (${suffix} ${n++})`;
    const c: Caller = { id: e.personId, name, team: false, here: true };
    x.people.push(c);
    return c;
  }
  fromCall(e: CallEvent) {
    if (this.m.endedAt || this.events.includes(e.key)) return; // Recall.ai sends an event again if our answer was slow
    this.events = [...this.events.slice(-99), e.key];
    if (/^muster$/i.test(e.name)) return; // Muster itself
    const before = this.m.external!.people.length, c = this.caller(e);
    if (e.kind === "went") c.here = false;
    if (e.kind === "came" || e.kind === "went" || this.m.external!.people.length !== before) { save(this.m); this.sync(); }
    if (e.kind === "said") this.heard(c, e.text);
    if (e.kind === "typed" && e.text && this.m.listening) this.muster.heard(this.line("chat", c.name, e.text, c.team));
  }

  async finish(by: string) {
    const m = this.m;
    if (m.endedAt) return;
    this.muster.stop();
    m.endedAt = Date.now(); m.muster = "listening";
    this.line("note", "", by ? `${by} ended the meeting` : "The call ended");
    audit("meet.ended", { meeting: m.id, by: by || "the call" });
    if (isActive(m.external)) void this.bridge!.leave();
    for (const w of this.waiting.values()) { send(w.ws, { type: "refused", reason: "The meeting has ended." }); w.ws.close(); }
    for (const g of this.people.values()) if (!g.team) { send(g.ws, { type: "refused", reason: "The meeting has ended." }); g.ws.close(); }
    this.sync();
    await this.muster.wrapUp();
  }

  heard(p: { name: string; team: boolean }, text: string) {
    if (!text || !this.m.listening) return;
    if (asksToStop(text)) { this.line("voice", p.name, text, p.team); if (this.muster.thinking || this.spoken.some(s => s.at > Date.now() - 20_000)) this.muster.stop(); return; }
    if (isEcho(text, this.spoken.filter(s => s.at > Date.now() - 45_000).map(s => s.text))) return;
    if (this.m.lines.some(l => l.kind === "voice" && l.who !== p.name && l.at > Date.now() - 4000 && isSameSpeech(text, l.text))) return;
    this.muster.heard(this.line("voice", p.name, text, p.team));
  }

  async on(p: Person, msg: Msg) {
    const m = this.m;
    if (msg.type === "signal") { const to = this.people.get(str(msg.to, 60)); if (to) send(to.ws, { type: "signal", from: p.id, data: msg.data }); return; }
    if (msg.type === "media") { p.audio = msg.audio === true; p.video = msg.video === true; p.screen = msg.screen === true; return this.sync(); }
    if (!m.endedAt) {
      if (msg.type === "utterance") return this.heard(p, str(msg.text, 2000));
      if (msg.type === "chat") { const text = str(msg.text, 4000); if (text) this.muster.heard(this.line("chat", p.name, text, p.team)); return; }
      if (msg.type === "summon") return this.muster.summon(p.name);
      if (msg.type === "stop") return this.muster.stop();
    }
    // Decisions and settings are for the team, not guests.
    if (!p.team) return;
    if (msg.type === "admit") { const w = this.waiting.get(str(msg.id, 60)); if (w) await this.admit(w); return; }
    if (msg.type === "deny") { const w = this.waiting.get(str(msg.id, 60)); if (w) { send(w.ws, { type: "refused", reason: "The team didn't let you in." }); w.ws.close(); } return; }
    if (msg.type === "listening") { m.listening = msg.on === true; this.line("note", "", `${p.name} turned Muster's listening ${m.listening ? "on" : "off"}`); if (!m.listening) this.muster.stop(); return this.sync(); }
    if (msg.type === "notes") { m.notes = typeof msg.text === "string" ? msg.text.slice(0, MAX_NOTES) : ""; save(m); return this.sync(); }
    if (msg.type === "plan") { if (msg.ok === true) this.muster.agree(Number(msg.id), p.name); else this.muster.reject(Number(msg.id), p.name); return; }
    if (msg.type === "review") return this.muster.review(Number(msg.id), msg.ok === true, str(msg.comment, 4000), p.name);
    if (msg.type === "retry") return this.muster.retry(Number(msg.id), p.name);
    if (msg.type === "trace") return void this.muster.checkAlignment();
    if (msg.type === "golive") return this.muster.delivery.goLive(str(msg.sha, 64), p.name);
    if (msg.type === "approval") {
      const id = str(msg.id, 20);
      if (!this.approvals.has(id)) return; // only this meeting's own requests
      this.approvals.delete(id); this.sync();
      await resolveApproval(id, msg.ok === true, p.name);
      return;
    }
    if (msg.type === "end") return this.finish(p.name);
    const x = m.external;
    if (!x || !this.bridge || m.endedAt) return;
    if (msg.type === "trust") {
      const c = x.people.find(q => q.id === str(msg.id, 60));
      if (!c) return;
      c.team = msg.on === true;
      audit("meet.trust", { meeting: m.id, name: c.name, on: c.team, by: p.name });
      this.line("note", "", `${p.name} ${c.team ? "let" : "no longer lets"} ${c.name} agree plans and approve work`);
      return this.sync();
    }
    if (msg.type === "resend" && !isActive(x)) return void this.bridge.send();
    if (msg.type === "share") {
      if (msg.id !== undefined) { x.showing = msg.id === 0 && m.traces.length ? 0 : m.tasks.find(t => t.id === Number(msg.id))?.id; this.sync(); }
      return this.bridge.share(msg.on === true);
    }
  }
}

const rooms = new Map<string, Room>();
function roomFor(id: string): Room | undefined {
  const m = getMeeting(id);
  if (m && !rooms.has(id)) rooms.set(id, new Room(m));
  return rooms.get(id);
}

export function mountMeet(app: Express) {
  app.set("trust proxy", 1); // hosts such as Render put one proxy in front
  const page = join(ASSISTANT_ROOT, "public/meet/index.html");
  app.use("/crew", express.static(join(REPO_ROOT, "site"), { index: false, extensions: [], maxAge: "1h" }));
  app.use("/meet-assets", express.static(join(ASSISTANT_ROOT, "public/meet"), { index: false }));
  app.get(["/meet", "/meet/:id"], (_req, res) => res.sendFile(page));
  app.get("/meet/:id/stage", (_req, res) => res.sendFile(join(ASSISTANT_ROOT, "public/meet/stage.html")));

  const guard = (req: Request, res: Response): boolean => {
    const ip = req.ip ?? "";
    if (closed()) { res.status(503).json({ error: "Meetings are off until MUSTER_TEAM_CODE is set on the server." }); return false; }
    if (locked(ip)) { res.status(429).json({ error: "Too many wrong codes. Try again in 10 minutes." }); return false; }
    if (codeOk(req.get("x-team-code"))) return true;
    failed(ip); res.status(401).json({ error: "That team code isn't right." }); return false;
  };
  app.get("/api/meet", (req, res) => {
    if (!guard(req, res)) return;
    res.json({ meetings: listMeetings().slice(0, 50).map(m => ({ id: m.id, title: m.title, createdAt: m.createdAt, endedAt: m.endedAt, review: m.tasks.filter(t => t.status === "review").length, working: m.tasks.filter(t => t.status === "working").length })) });
  });
  app.post("/api/meet", (req, res) => {
    if (!guard(req, res)) return;
    const pasted = str(req.body?.link, 5000), call = parseCallLink(pasted), problem = pasted ? setupProblem() : null;
    if (pasted && !call) return void res.status(400).json({ error: "That isn't a Microsoft Teams or Google Meet link. Copy the join link from the invitation." });
    if (problem) return void res.status(400).json({ error: problem });
    const m = createMeeting(str(req.body?.title, 120) || "Team meeting", typeof req.body?.notes === "string" ? req.body.notes.slice(0, MAX_NOTES) : "", call ? makeCall(call.url, call.platform, publicUrl(req.get("host") ?? "")) : undefined);
    audit("meet.created", { meeting: m.id, title: m.title, platform: call?.platform });
    if (call) void roomFor(m.id)!.bridge!.send();
    res.json({ id: m.id });
  });
  app.get("/api/meet/voice/:clip", (req, res) => {
    const clip = getClip(String(req.params.clip));
    if (!clip) return void res.sendStatus(404);
    res.type("audio/mpeg").send(clip);
  });
  // What Recall.ai hears in the outside call. The token is this meeting's own key.
  app.post("/api/meet/:id/recall", (req, res) => {
    const m = getMeeting(String(req.params.id));
    if (!m || !keyOk(m.external, req.query.token)) return void res.sendStatus(404);
    res.sendStatus(200);
    const e = readEvent(req.body);
    if (e) roomFor(m.id)!.fromCall(e);
  });
  // Calls that were running when the server stopped, and software that was on its way up.
  for (const m of listMeetings()) if ((!m.endedAt && isActive(m.external)) || m.site?.preview === "waiting" || m.site?.live?.state === "waiting") roomFor(m.id);
  // The lobby needs to know whether the link works, before anyone joins. The title is only shown to people who are let in.
  app.get("/api/meet/:id", (req, res) => {
    const m = getMeeting(String(req.params.id));
    if (!m) return void res.status(404).json({ error: "No meeting has that link." });
    res.json({ ended: Boolean(m.endedAt), codeNeeded: Boolean(teamCode()), platform: m.external?.platform ?? null });
  });
}

/** Live connections. Attach to the HTTP server once it is listening. */
export function attachMeet(server: Server) {
  const wss = new WebSocketServer({ server, path: "/ws/meet", maxPayload: 256 * 1024 });
  wss.on("connection", (ws, req) => {
    const fwd = String(req.headers["x-forwarded-for"] ?? "").split(",").at(-1)!.trim();
    const ip = fwd || req.socket.remoteAddress || "";
    let person: Person | null = null, room: Room | undefined;
    let alive = true;
    ws.on("pong", () => { alive = true; });
    const ping = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping(); }, 25_000);
    const refuse = (reason: string, code?: string) => { send(ws, { type: "refused", reason, code }); ws.close(); };
    const greet = setTimeout(() => { if (!person) ws.close(); }, 10_000);

    ws.on("message", async raw => {
      let msg: Msg;
      try { msg = JSON.parse(String(raw)) as Msg; } catch { return; }
      try {
        if (person && room) { if (room.people.has(person.id)) await room.on(person, msg); return; }
        if (msg.type === "stage" && !room) {
          const r = roomFor(str(msg.meeting, 20));
          if (!r || !keyOk(r.m.external, msg.key)) return refuse("This page only works inside Muster's own call.");
          clearTimeout(greet); room = r;
          return r.openStage(ws);
        }
        if (msg.type !== "join" || room) return;
        if (closed()) return refuse("Meetings are off until MUSTER_TEAM_CODE is set on the server.");
        room = roomFor(str(msg.meeting, 20));
        if (!room) return refuse("No meeting has that link.");
        const name = str(msg.name, 40).replace(/[\n\r:()<>]/g, " ").trim();
        if (!name) return refuse("Please enter your name.");
        const given = str(msg.code, 200);
        if (given && locked(ip)) return refuse("Too many wrong codes. Try again in 10 minutes.");
        const team = codeOk(given);
        if (given && !team) { failed(ip); return refuse("That team code isn't right.", "code"); }
        if (room.m.endedAt && !team) return refuse("The meeting has ended.");
        const known = room.passes.has(str(msg.pass, 60));
        person = { id: randomUUID(), name, team, ws, audio: msg.audio === true, video: msg.video === true, screen: false, pass: known ? str(msg.pass, 60) : randomUUID() };
        if (known) for (const old of room.people.values()) if (old.pass === person.pass) { room.left(old); old.ws.terminate(); }
        if (team || known) return await room.admit(person);
        if (room.waiting.size >= 20) return refuse("Too many people are waiting. Try again soon.");
        room.waiting.set(person.id, person);
        send(ws, { type: "wait" });
        room.sync();
      } catch (e) {
        send(ws, { type: "problem", text: e instanceof Error ? e.message : String(e) });
      }
    });
    ws.on("close", () => { clearInterval(ping); clearTimeout(greet); room?.stages.delete(ws); if (person && room) room.left(person); });
    ws.on("error", () => ws.terminate());
  });
}
