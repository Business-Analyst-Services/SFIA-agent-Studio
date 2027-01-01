// Offline test of the meeting room: two people, a plan, agents, review, restart. Run: npm test
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import http from "node:http";
import { WebSocket } from "ws";
import { fakeClaude } from "./fake-claude.js";

const fake = fakeClaude();
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${await fake.listen()}`;
process.env.ANTHROPIC_API_KEY = "test";
process.env.MUSTER_DATA_DIR = mkdtempSync(join(tmpdir(), "muster-"));
process.env.MUSTER_TEAM_CODE = "kelpie";
process.env.MUSTER_SETTLE_MS = "10";
// A stand-in for the voice service.
const eleven = http.createServer((req, res) => { assert.equal(req.headers["xi-api-key"], "xi"); req.resume(); res.end("MP3"); });
await new Promise<void>(ok => eleven.listen(0, ok));
Object.assign(process.env, { ELEVENLABS_API_KEY: "xi", ELEVENLABS_VOICE_ID: "v", ELEVENLABS_BASE_URL: `http://127.0.0.1:${(eleven.address() as { port: number }).port}` });

const { asksToStop, callsMuster, isEcho, isSameSpeech, takeSentences } = await import("./meet/hearing.js");
for (const t of ["Muster, join us", "can we ask muster about that", "Hey mustard, join us", "Master, what do you think"]) assert.ok(callsMuster(t), t);
for (const t of ["we must have that by Friday", "the master branch is broken", "pass the mustard"]) assert.ok(!callsMuster(t), t);
assert.ok(asksToStop("Muster, stop") && asksToStop("hang on") && !asksToStop("stop the release on Friday"));
assert.ok(isEcho("what do you need by the end", ["What do you need by the end of this meeting?"]));
assert.ok(!isEcho("yes", ["yes"]) && !isEcho("we need the user story first", ["What do you need by the end of this meeting?"]));
assert.ok(isSameSpeech("we need an onboarding flow", "we need an onboarding flow please"));
assert.deepEqual(takeSentences("That sounds good to me. What about version 1.5 of it? And"), { sentences: ["That sounds good to me.", "What about version 1.5 of it?"], rest: "And" });
console.log("✓ hearing: called by name, stop, echo, double pick-up");

const { app } = await import("./channels/web.js");
const { mountMeet, attachMeet } = await import("./meet/room.js");
const store = await import("./meet/store.js");
mountMeet(app);
const server = app.listen(0);
await new Promise(ok => server.once("listening", ok));
attachMeet(server);
const base = `127.0.0.1:${(server.address() as { port: number }).port}`;
const post = (code: string, body: object = {}) => fetch(`http://${base}/api/meet`, { method: "POST", headers: { "content-type": "application/json", "x-team-code": code }, body: JSON.stringify(body) });

assert.equal((await post("wrong")).status, 401);
const { id } = await (await post("kelpie", { title: "Onboarding", notes: "Starters get a laptop on day one." })).json() as { id: string };
assert.match(id, /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
assert.equal((await fetch(`http://${base}/api/meet`)).status, 401);
assert.equal((await fetch(`http://${base}/api/meet/xxx-xxxx-xxx`)).status, 404);
assert.ok(!(await (await fetch(`http://${base}/api/meet/${id}`)).text()).includes("Onboarding"));
assert.equal((await fetch(`http://${base}/meet/${id}`)).status, 200);
assert.equal((await fetch(`http://${base}/crew/menagerie.js`)).status, 200);
console.log("✓ meetings need the team code, and links don't reveal titles");

/* eslint-disable @typescript-eslint/no-explicit-any */
class Client {
  got: any[] = []; state: any; me: any;
  ws: WebSocket;
  constructor(join: object) {
    this.ws = new WebSocket(`ws://${base}/ws/meet`);
    this.ws.on("open", () => this.send({ type: "join", meeting: id, ...join }));
    this.ws.on("message", d => { const m = JSON.parse(String(d)); this.got.push(m); if (m.state) this.state = m.state; if (m.type === "welcome") this.me = m.you; });
  }
  send(m: object) { this.ws.send(JSON.stringify(m)); }
  async until<T>(what: string, f: (c: Client) => T): Promise<NonNullable<T>> {
    for (let i = 0; i < 300; i++) { const v = f(this); if (v) return v; await new Promise(ok => setTimeout(ok, 10)); }
    throw new Error(`Timed out waiting for: ${what}. Last: ${JSON.stringify(this.got.slice(-4)).slice(0, 1500)}`);
  }
  type(t: string) { return this.got.filter(m => m.type === t); }
}
const pause = (ms: number) => new Promise(ok => setTimeout(ok, ms));

const bad = new Client({ name: "Eve", code: "nope" });
await bad.until("refusal", c => c.type("refused")[0]);
const dana = new Client({ name: "Dana", code: "kelpie" });
await dana.until("welcome", c => c.me);
const guest = new Client({ name: "Dana" });
await guest.until("lobby", c => c.type("wait")[0]);
guest.send({ type: "chat", text: "Muster join us" }); // not let in yet
const w = await dana.until("knock", c => c.type("waiting").at(-1)?.people[0]);
dana.send({ type: "admit", id: w.id });
await guest.until("welcome", c => c.me);
assert.equal(guest.me.name, "Dana (2)"); assert.equal(guest.me.team, false);
assert.deepEqual(guest.type("welcome")[0].call, [dana.me.id]);
assert.ok(!dana.type("line").some(l => l.line.kind === "chat"));
guest.send({ type: "signal", to: dana.me.id, data: { candidate: "x" } });
assert.equal((await dana.until("signal", c => c.type("signal")[0])).from, guest.me.id);
console.log("✓ guests wait to be let in, and can't take a team member's name");

dana.send({ type: "utterance", text: "We should talk about the roadmap" });
await pause(80);
assert.equal(fake.seen.length, 0);
assert.equal(dana.state.muster, "listening");
dana.send({ type: "utterance", text: "Muster, join us" });
const first = await dana.until("Muster speaking", c => c.type("speak")[0]);
assert.match(first.text, /G'day/);
assert.equal(await (await fetch(`http://${base}/api/meet/voice/${first.audio}`)).text(), "MP3");
await dana.until("Muster in", c => c.state.muster === "in" && !c.state.thinking);
assert.match(fake.seen[0], /laptop on day one/);
console.log("✓ quiet until called, then joins, speaks, and has read the notes");

guest.send({ type: "utterance", text: "What do you need by the end of this meeting" }); // speaker echo
dana.send({ type: "utterance", text: "We need an onboarding flow for new starters" }); // no name needed mid-dialogue
const plan = await dana.until("a plan", c => c.state.plan);
assert.deepEqual(plan.assignments.map((a: any) => a.name), ["Business analysis 1", "Business analysis 2", "Testing"]);
await dana.until("Muster to finish", c => !c.state.thinking);
assert.ok(!dana.type("line").some(l => l.line.who === "Dana (2)" && l.line.kind === "voice"));
guest.send({ type: "plan", id: plan.id, ok: true });
guest.send({ type: "utterance", text: "Yes go ahead" });
await dana.until("a refusal", c => c.type("speak").some(s => /someone from the team/.test(s.text)));
assert.equal(dana.state.plan.status, "proposed"); assert.equal(dana.state.tasks.length, 0);
console.log("✓ plan on screen with named copies, and a guest can't start the work");

await dana.until("Muster to finish", c => !c.state.thinking);
dana.send({ type: "utterance", text: "Yes, I agree" });
await dana.until("finished work", c => c.state.tasks.length === 3 && c.state.tasks.every((t: any) => t.status === "review"));
assert.equal(dana.state.plan.agreedBy, "Dana");
const work = dana.type("output").filter(o => o.taskId);
assert.deepEqual(work.map(o => o.taskId), dana.state.tasks.map((t: any) => t.id)); // each waits for the work it builds on
assert.ok(!work[0].output.includes("SPOKEN"));
assert.ok(dana.type("speak").some(s => s.who === "Testing" && s.taskId));
await dana.until("wrap", c => c.type("speak").some(s => /ready on screen/.test(s.text)));
console.log("✓ agents join after a spoken yes, deliver, and present their own work");

const [a, b] = dana.state.tasks;
await dana.until("the checks", c => c.state.traces.length === 3 && c.state.traces.every((t: any) => t.state === "done"));
const pairs = () => dana.state.traces.map((t: any) => `${t.from - a.id}>${t.to - a.id} ${t.covered}/${t.total} ${t.gaps}`).sort();
assert.deepEqual(pairs(), ["0>1 2/3 2", "0>2 1/3 2", "1>2 1/2 1"]); // every pair, and the first list all the way through
let matrix = dana.type("output").findLast(o => o.taskId === 0).output as string;
assert.match(matrix, /\| R-01 A checklist is created \| Must \| Covered \| Covered \| Covered \|/);
assert.match(matrix, /\| R-02 The manager is told within one day \| Must \| Covered \| Not aligned \| Not aligned \|/);
assert.match(matrix, /\| R-03 The checklist is archived \| Could \| Missing \| Missing \| Missing \|/);
assert.match(matrix, /S-03 Order a desk plant \| Process map \| Extra/);
assert.match(fake.seen.at(-1)!, /Not aligned: R-02/);
assert.ok(!JSON.stringify(dana.state.tasks).includes('"items"'));
console.log("✓ each deliverable is checked against the ones before it, and the gaps reach the screen and Muster");

guest.send({ type: "review", id: a.id, ok: true });
dana.send({ type: "review", id: a.id, ok: true });
dana.send({ type: "review", id: b.id, ok: false, comment: "Add week two" });
await dana.until("approval", c => c.state.tasks[0].status === "approved");
assert.equal(dana.state.tasks[0].reviewedBy, "Dana");
await dana.until("version 2", c => c.state.tasks[1].round === 2 && c.state.tasks[1].status === "review");
await dana.until("a new check", c => c.state.traces.every((t: any) => t.state === "done" && !t.redoing));
const tests = dana.state.tasks[2], asked = dana.type("output").length;
guest.send({ type: "trace" }); await pause(50);
assert.equal(dana.type("output").length, asked, "a guest can't start a check");
dana.send({ type: "review", id: tests.id, ok: false, comment: "Make it one day" });
await dana.until("the tests redone and checked", c => c.type("output").length > asked + 2 && c.state.tasks[2].status === "review" && c.state.traces.every((t: any) => t.state === "done" && !t.redoing));
console.log("✓ work that changes is checked again");
console.log("✓ team approves or sends work back, and the agent does another version");

const { requestApproval } = await import("./approvals.js");
const { resolveApproval } = await import("./approvals.js");
void resolveApproval; const foreign = requestApproval({ agentId: "testing", tool: { serverId: "x", name: "create_issue", exposedName: "x__c", description: "", inputSchema: {}, risk: "write" }, input: {}, reason: "", notifier: { say: async () => {}, askApproval: async () => {} }, requestedBy: "elsewhere" });
dana.send({ type: "approval", id: foreign.id, ok: true });
await pause(50);
assert.ok((await import("./approvals.js")).getPending(foreign.id), "a meeting must not approve another conversation's action");
console.log("✓ a meeting can only approve its own agents' actions");

dana.ws.terminate();
const again = new Client({ name: "Dana", code: "kelpie", pass: dana.me.pass });
await again.until("rejoin", c => c.me);
assert.equal(again.me.name, "Dana");
again.send({ type: "end" });
await guest.until("goodbye", c => c.type("refused")[0]);
await again.until("record", c => c.state.summary);
assert.match(again.state.summary, /What was agreed/);
again.send({ type: "review", id: b.id, ok: true });
await again.until("review after the meeting", c => c.state.tasks[1].status === "approved");
store.flush();
const saved = JSON.parse(readFileSync(join(process.env.MUSTER_DATA_DIR!, "meetings", readdirSync(join(process.env.MUSTER_DATA_DIR!, "meetings"))[0]), "utf8"));
assert.equal(saved.tasks.length, 3); assert.ok(saved.endedAt);
assert.match(readFileSync(join(process.env.MUSTER_DATA_DIR!, "logs/audit.jsonl"), "utf8"), /meet\.plan_agreed/);
console.log("✓ dropped connections rejoin; ending writes the record, and work can still be reviewed\nAll meeting tests passed.");
process.exit(0);
