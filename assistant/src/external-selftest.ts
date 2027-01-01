// Offline test of Muster in a Teams call, with stand-ins for Recall.ai, Claude and the voice service. Run: npm test
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import http from "node:http";
import { WebSocket } from "ws";
import { fakeClaude } from "./fake-claude.js";
import { fakeRecall } from "./fake-recall.js";

const recall = fakeRecall(), claude = fakeClaude();
const voices: string[] = [];
const eleven = http.createServer((req, res) => { voices.push(req.url!); req.resume(); res.end("MP3"); });
await new Promise<void>(ok => eleven.listen(0, ok));
Object.assign(process.env, {
  ANTHROPIC_BASE_URL: `http://127.0.0.1:${await claude.listen()}`, ANTHROPIC_API_KEY: "test", MUSTER_DATA_DIR: mkdtempSync(join(tmpdir(), "muster-")),
  MUSTER_TEAM_CODE: "kelpie", MUSTER_SETTLE_MS: "10", MUSTER_PUBLIC_URL: "https://muster.example", RECALL_BASE_URL: await recall.listen(), RECALL_POLL_MS: "20", RECALL_RETRY_MS: "20",
  ELEVENLABS_API_KEY: "xi", ELEVENLABS_VOICE_ID: "main", ELEVENLABS_AGENT_VOICE_IDS: "other", ELEVENLABS_BASE_URL: `http://127.0.0.1:${(eleven.address() as { port: number }).port}`,
});
delete process.env.RECALL_API_KEY; delete process.env.RECALL_REGION;

const { parseCallLink, readEvent } = await import("./meet/external.js");
const LINK = "https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%7d";
assert.equal(parseCallLink(`Join the meeting now <${LINK}>\nMeeting ID: 123`)?.url, LINK);
assert.equal(parseCallLink(`https://aus01.safelinks.protection.outlook.com/ap/t-59584e83/?url=${encodeURIComponent(LINK)}&data=05`)?.url, LINK);
assert.equal(parseCallLink("Join:\nhttps://teams.microsoft.com/meet/4935000000000?p=AbCdEf123\n\nMeeting ID:\n493")?.url, "https://teams.microsoft.com/meet/4935000000000?p=AbCdEf123");
assert.equal(parseCallLink("https://meet.google.com/abc-defg-hij")?.platform, "Google Meet");
for (const bad of ["https://teams.microsoft.com.evil.example/x", "http://teams.microsoft.com/l/x", "https://example.com/?u=https://teams.microsoft.com/l/x", "https://teams.microsoft.com/", "hello"]) assert.equal(parseCallLink(bad), null, bad);
assert.equal(readEvent({ event: "transcript.data" }), null);
console.log("✓ Teams and Meet links are found in invitations, and others are refused");

const { app } = await import("./channels/web.js");
const { mountMeet, attachMeet } = await import("./meet/room.js");
const store = await import("./meet/store.js");
mountMeet(app);
const server = app.listen(0);
await new Promise(ok => server.once("listening", ok));
attachMeet(server);
const base = `127.0.0.1:${(server.address() as { port: number }).port}`;
const create = async (link: string) => { const r = await fetch(`http://${base}/api/meet`, { method: "POST", headers: { "content-type": "application/json", "x-team-code": "kelpie" }, body: JSON.stringify({ title: "Client call", notes: "Starters get a laptop on day one.", link }) }); return { status: r.status, ...(await r.json() as { id: string; error: string }) }; };

assert.match((await create("https://zoom.us/j/1")).error, /isn't a Microsoft Teams/);
assert.match((await create(LINK)).error, /RECALL_API_KEY/);
process.env.RECALL_API_KEY = "rk"; process.env.RECALL_REGION = "tokyo";
assert.match((await create(LINK)).error, /must be one of/);
process.env.RECALL_REGION = "ap-northeast-1";
assert.equal(recall.calls.length, 0);

/* eslint-disable @typescript-eslint/no-explicit-any */
class Client {
  got: any[] = []; state: any; closed = false;
  ws = new WebSocket(`ws://${base}/ws/meet`);
  constructor(first: object) {
    this.ws.on("open", () => this.send(first));
    this.ws.on("close", () => { this.closed = true; });
    this.ws.on("message", d => { const m = JSON.parse(String(d)); this.got.push(m); if (m.state) this.state = m.state; });
  }
  send(m: object) { this.ws.send(JSON.stringify(m)); }
  type(t: string) { return this.got.filter(m => m.type === t); }
  async until<T>(what: string, f: (c: Client) => T): Promise<NonNullable<T>> {
    for (let i = 0; i < 300; i++) { const v = f(this); if (v) return v; await new Promise(ok => setTimeout(ok, 10)); }
    throw new Error(`Timed out waiting for: ${what}. Last: ${JSON.stringify(this.got.slice(-3)).slice(0, 1500)}`);
  }
}
const pause = (ms: number) => new Promise(ok => setTimeout(ok, ms));

const { id } = await create(LINK);
const host = new Client({ type: "join", meeting: id, name: "Dana", code: "kelpie" });
await host.until("the bot", () => recall.calls[0]);
const made = recall.calls[0];
assert.equal(made.auth, "Token rk");
assert.equal(made.body.meeting_url, LINK);
assert.equal(made.body.recording_config.retention, null);
const camera = new URL(made.body.output_media.camera.config.url), hook = new URL(made.body.recording_config.realtime_endpoints[0].url);
assert.equal(camera.origin, "https://muster.example"); assert.equal(hook.origin, "https://muster.example");
assert.equal((await fetch(`http://${base}${camera.pathname}`)).status, 200);
await host.until("joining", c => c.state?.external.status === "joining");
assert.ok(!JSON.stringify(host.got).includes(camera.searchParams.get("key")!));
recall.bot.status.push({ code: "in_waiting_room" });
await host.until("lobby", c => c.state.external.status === "lobby");
recall.bot.status.push({ code: "in_call_not_recording" }, { code: "in_call_recording" });
await host.until("in the call", c => c.state.external.status === "in");
await host.until("hello in the chat", () => recall.calls.find(c => c.path === "bot-1/send_chat_message/"));
console.log("✓ sends Muster, follows it through the lobby, and says in the chat that it is listening");

const wrong = new Client({ type: "stage", meeting: id, key: "nope" });
await wrong.until("refusal", c => c.closed);
const stage = new Client({ type: "stage", meeting: id, key: camera.searchParams.get("key") });
await stage.until("stage", c => c.state);
assert.ok(!JSON.stringify(stage.got).includes("laptop"));
let clock = 0;
const event = (event: string, pid: number, name: string, data: object) => fetch(`http://${base}${hook.pathname}${hook.search}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ event, data: { data: { participant: { id: pid, name }, ...data }, bot: { id: "bot-1" } } }) });
const say = (pid: number, name: string, text: string, at = ++clock) => event("transcript.data", pid, name, { words: text.split(" ").map(t => ({ text: t, start_timestamp: { relative: at } })) });
assert.equal((await fetch(`http://${base}${hook.pathname}?token=nope`, { method: "POST" })).status, 404);

await event("participant_events.join", 1, "Dana", { timestamp: { absolute: "a" } });
await event("participant_events.join", 2, "Sam", { timestamp: { absolute: "b" } });
await host.until("people", c => c.state.external.people.length === 2);
assert.deepEqual(host.state.external.people.map((p: any) => [p.name, p.team]), [["Dana (Teams)", false], ["Sam", false]]);
await say(2, "Sam", "Morning everyone");
await pause(60);
assert.equal(claude.seen.length, 0);
await say(1, "Dana", "Muster, join us", 50); await say(1, "Dana", "Muster, join us", 50); // sent twice by Recall.ai
const hi = await stage.until("Muster's voice", c => c.type("speak")[0]);
assert.match(hi.text, /G'day/); assert.ok(hi.audio);
assert.equal(host.type("line").filter(l => l.line.text === "Muster, join us").length, 1);
assert.match(claude.seen[0], /Microsoft Teams call/);
console.log("✓ hears people by name, and speaks into the call when called");

await host.until("Muster to finish", c => !c.state.thinking);
await event("participant_events.chat_message", 2, "Sam", { data: { text: "We need an onboarding flow" }, timestamp: { absolute: "c" } });
await stage.until("a plan on the tile", c => c.state.plan?.status === "proposed");
await host.until("Muster to finish", c => !c.state.thinking);
await say(1, "Dana", "Yes go ahead");
await stage.until("a refusal", c => c.type("speak").some(s => /someone from the team/.test(s.text)));
assert.equal(host.state.tasks.length, 0);
await host.until("Muster to finish", c => !c.state.thinking);
host.send({ type: "trust", id: "1", on: true });
await host.until("permission", c => c.state.external.people[0].team);
await say(1, "Dana", "Yes I agree");
await host.until("finished work", c => c.state.tasks.length === 3 && c.state.tasks.every((t: any) => t.status === "review"));
assert.equal(host.state.plan.agreedBy, "Dana (Teams)");
await stage.until("agents speaking", c => c.type("speak").some(s => s.taskId && s.audio));
assert.ok(voices.some(v => v.endsWith("/main")) && voices.some(v => v.endsWith("/other")));
console.log("✓ only people the team allows can agree the plan by voice; agents present in the call");

host.send({ type: "share", on: true, id: host.state.tasks[0].id });
await host.until("sharing", c => c.state.external.sharing);
assert.ok(recall.calls.at(-1)!.body.screenshare.config.url.includes("view=screen"));
assert.equal((await stage.until("the work", c => c.state.showing)), host.state.tasks[0].id);
await host.until("the matrix", c => c.state.traces.length && c.state.traces.every((t: any) => t.state === "done"));
host.send({ type: "share", on: true, id: 0 });
await stage.until("the matrix on the shared screen", c => c.state.showing === 0 && c.got.some((g: any) => g.type === "output" && g.taskId === 0 && /Traceability matrix/.test(g.output)));
host.send({ type: "share", on: false });
await host.until("not sharing", c => !c.state.external.sharing);
assert.deepEqual([recall.calls.at(-1)!.method, recall.calls.at(-1)!.body], ["DELETE", { screenshare: true }]);

recall.bot.status.push({ code: "call_ended", sub_code: "bot_kicked_from_call" }, { code: "done" });
await host.until("left", c => c.state.external.status === "left");
assert.match(host.state.external.reason, /removed Muster/); assert.ok(!host.state.endedAt);
host.send({ type: "resend" });
await host.until("a second bot", () => recall.bot.made === 2);
recall.bot.status.push({ code: "in_call_recording" });
await host.until("back in", c => c.state.external.status === "in");
await say(1, "Eve", "Hello"); // the new call numbers people afresh
const eve = await host.until("Eve", c => c.state.external.people.find((p: any) => p.name === "Eve"));
assert.equal(eve.team, false);
recall.bot.status.push({ code: "call_ended", sub_code: "timeout_exceeded_everyone_left" });
await host.until("the record", c => c.state.endedAt && c.state.summary);
console.log("✓ shares its screen, can be sent back in, and writes the record when the call ends");

const two = await create(LINK);
const h2 = new Client({ type: "join", meeting: two.id, name: "Dana", code: "kelpie" });
await h2.until("a bot id", c => c.state && store.getMeeting(two.id)!.external!.botId);
h2.send({ type: "end" });
await h2.until("leaving", () => recall.calls.at(-1)!.path === `${store.getMeeting(two.id)!.external!.botId}/leave_call/`);
recall.bot.refuse = 401;
const three = await create(LINK);
const h3 = new Client({ type: "join", meeting: three.id, name: "Dana", code: "kelpie" });
await h3.until("a clear reason", c => c.state?.external.status === "failed" && /didn't accept the key/.test(c.state.external.reason));
recall.bot.refuse = 0;

// MiniMax takes over when it has a key, and its errors arrive inside a 200 answer.
const { synthesise, getClip } = await import("./meet/services.js");
const asked: any[] = []; let code = 0;
const mini = http.createServer((req, res) => { let b = ""; req.on("data", c => (b += c)); req.on("end", () => { asked.push({ auth: req.headers.authorization, path: req.url, ...JSON.parse(b) }); res.end(JSON.stringify(code ? { data: null, base_resp: { status_code: code, status_msg: "login fail" } } : { data: { audio: Buffer.from("MP3").toString("hex"), status: 2 }, base_resp: { status_code: 0, status_msg: "success" } })); }); });
await new Promise<void>(ok => mini.listen(0, ok));
Object.assign(process.env, { MINIMAX_API_KEY: "mm", MINIMAX_BASE_URL: `http://127.0.0.1:${(mini.address() as { port: number }).port}` });
assert.equal(getClip((await synthesise("G'day"))!)?.toString(), "MP3");
assert.deepEqual([asked[0].auth, asked[0].path, asked[0].voice_setting.voice_id], ["Bearer mm", "/v1/t2a_v2", "English_Aussie_Bloke"]);
await synthesise("Done", "Testing"); assert.notEqual(asked[1].voice_setting.voice_id, "English_Aussie_Bloke");
code = 1004; assert.equal(await synthesise("G'day"), undefined);
console.log("✓ MiniMax speaks for Muster and the agents, and a refused key falls back");

recall.bot.refuse = 507;
const four = await create(LINK), before = recall.calls.length;
await pause(30); recall.bot.refuse = 0;
await h3.until("a retry", () => store.getMeeting(four.id)!.external!.botId && recall.calls.length > before);
console.log("✓ ending takes Muster out; a bad key is explained; a busy Recall.ai is tried again\nAll outside call tests passed.");
process.exit(0);
