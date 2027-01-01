// Offline test of building software: stand-ins for Claude, its workspaces and GitHub, but real git. Run: npm test
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

/* eslint-disable @typescript-eslint/no-explicit-any */
const tmp = mkdtempSync(join(tmpdir(), "muster-build-test-"));
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const listen = (s: http.Server) => new Promise<string>(ok => s.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${(s.address() as { port: number }).port}`)));
const read = async (req: http.IncomingMessage) => { const c: Buffer[] = []; for await (const x of req) c.push(x as Buffer); return Buffer.concat(c); };
const KEY = "github_pat_secret";

// ---------- GitHub: a real bare repository behind git's own web server, and the few API calls Muster makes ----------
const bare = join(tmp, "acme", "crm.git"), seed = join(tmp, "seed");
execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]); git(bare, "config", "http.receivepack", "true");
execFileSync("git", ["init", "-q", "-b", "main", seed]); writeFileSync(join(seed, "README.md"), "# CRM\n");
git(seed, "add", "."); git(seed, "commit", "-qm", "start"); git(seed, "push", "-q", bare, "main");
const hub = { private: true, pulls: [] as any[], sites: new Map<string, { state: string; environment_url?: string }>(), merged: [] as any[], refused: 0 };
const backend = join(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), "git-http-backend");
const github = http.createServer(async (req, res) => {
  const u = new URL(req.url!, "http://x"), body = await read(req), json = (o: unknown, s = 200) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  if (u.pathname.startsWith("/acme/crm.git/")) {
    if (req.headers.authorization !== `Basic ${Buffer.from(`x-access-token:${KEY}`).toString("base64")}`) { hub.refused++; res.writeHead(401); return res.end(); }
    const out = execFileSync(backend, { input: body, maxBuffer: 1e8, env: { ...process.env, GIT_PROJECT_ROOT: tmp, GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: u.pathname, QUERY_STRING: u.search.slice(1), REQUEST_METHOD: req.method!, CONTENT_TYPE: req.headers["content-type"] ?? "", CONTENT_LENGTH: String(body.length), REMOTE_USER: "x", ...(req.headers["content-encoding"] ? { HTTP_CONTENT_ENCODING: String(req.headers["content-encoding"]) } : {}), ...(req.headers["git-protocol"] ? { GIT_PROTOCOL: String(req.headers["git-protocol"]) } : {}) } });
    const cut = out.indexOf("\r\n\r\n"), head = Object.fromEntries(out.subarray(0, cut).toString().split("\r\n").map(l => l.split(": ") as [string, string]));
    res.writeHead(Number(head.Status?.slice(0, 3) ?? 200), head); return res.end(out.subarray(cut + 4));
  }
  if (req.headers.authorization !== `Bearer ${KEY}`) return json({ message: "Bad credentials" }, 401);
  const p = u.pathname.replace("/repos/acme/crm", ""), b = body.length ? JSON.parse(String(body)) : {};
  if (p === "/user") return json({ id: 7, login: "owner" });
  if (p === "") return json({ default_branch: "main", private: hub.private });
  if (p === "/pulls" && req.method === "GET") return json(hub.pulls.filter(x => x.open && `acme:${x.head}` === u.searchParams.get("head")));
  if (p === "/pulls") { const pr = { number: hub.pulls.length + 1, html_url: `https://github.com/acme/crm/pull/${hub.pulls.length + 1}`, open: true, ...b }; hub.pulls.push(pr); return json(pr, 201); }
  if (p === "/deployments") return json(hub.sites.has(u.searchParams.get("sha")!) ? [{ id: u.searchParams.get("sha") }] : []);
  if (p.startsWith("/deployments/")) return json([hub.sites.get(p.split("/")[2])]);
  if (p.endsWith("/merge")) {
    const pr = hub.pulls[Number(p.split("/")[2]) - 1], head = git(bare, "rev-parse", pr.head);
    if (b.sha !== head) return json({ message: "Head branch was modified" }, 409);
    const sha = git(bare, "commit-tree", `${head}^{tree}`, "-p", "main", "-m", b.commit_title); git(bare, "update-ref", "refs/heads/main", sha);
    pr.open = false; hub.merged.push(b); return json({ sha });
  }
  json({ message: "Not Found" }, 404);
});

// ---------- Claude: agents that write documents, and workspaces that build ----------
const claude = { sessions: [] as any[], agents: 0, files: new Map<string, { name: string; data: Buffer }>(), seen: [] as string[], mode: "good", drops: 1 };
let n = 0;
const api = http.createServer(async (req, res) => {
  const u = new URL(req.url!, "http://x"), p = u.pathname.replace("/v1", ""), raw = await read(req);
  const json = (o: unknown) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  if (p === "/files" && req.method === "POST") {
    const f = (await new Response(new Uint8Array(raw), { headers: { "content-type": req.headers["content-type"]! } }).formData()).get("file") as File;
    const id = `file_${++n}`; claude.files.set(id, { name: f.name, data: Buffer.from(await f.arrayBuffer()) }); return json({ id });
  }
  if (p === "/files") return json({ data: claude.sessions.find(s => s.id === u.searchParams.get("scope_id")).out.map((id: string) => ({ id, filename: claude.files.get(id)!.name, size_bytes: claude.files.get(id)!.data.length, downloadable: true })), has_more: false });
  if (p.endsWith("/content")) return res.end(claude.files.get(p.split("/")[2])!.data);
  if (p.startsWith("/files/") && req.method === "DELETE") { claude.files.delete(p.split("/")[2]); return json({}); }
  const b = raw.length ? JSON.parse(String(raw)) : {};
  if (p === "/agents") { claude.agents++; return json({ id: "agent_1", ...b }); }
  if (p === "/environments") return json({ id: "env_1", ...b });
  if (p === "/sessions") {
    const s: any = { id: `sess_${++n}`, body: b, out: [], events: [], team: "" }; claude.sessions.push(s);
    assert.ok(!raw.includes(KEY), "the agent must never see the GitHub key");
    s.events.push({ id: `e${++n}`, type: "session.status_running" });
    const dir = join(tmp, s.id), put = (name: string, data: Buffer) => { const id = `file_${++n}`; claude.files.set(id, { name, data }); s.out.push(id); };
    writeFileSync(`${dir}.bundle`, claude.files.get(b.resources.find((r: any) => r.mount_path === "/repo.bundle").file_id)!.data);
    s.team = b.resources.filter((r: any) => r.mount_path.startsWith("/team/")).map((r: any) => String(claude.files.get(r.file_id)!.data)).join("\n");
    execFileSync("git", ["clone", "-q", "-b", "work", `${dir}.bundle`, dir], { stdio: "ignore" });
    s.had = existsSync(join(dir, "app.txt")) ? readFileSync(join(dir, "app.txt"), "utf8") : null;
    if (claude.mode === "workflow") { execFileSync("mkdir", ["-p", join(dir, ".github/workflows")]); writeFileSync(join(dir, ".github/workflows/x.yml"), "on: push"); }
    writeFileSync(join(dir, "app.txt"), `version ${s.id}`); git(dir, "add", "."); git(dir, "commit", "-qm", "one"); writeFileSync(join(dir, "test.txt"), s.id); git(dir, "add", "."); git(dir, "commit", "-qm", "two");
    git(dir, "bundle", "create", "-q", `${dir}.out`, "work");
    if (claude.mode !== "budget") { put("work.bundle", readFileSync(`${dir}.out`)); put("summary.md", Buffer.from("SPOKEN: The candidate list works. Try adding someone.\n\n# Candidate list\n\nAdd and search candidates.")); }
    s.end = [{ id: `e${++n}`, type: "span.outcome_evaluation_end", result: "satisfied" }, { id: `e${++n}`, type: "session.status_idle", stop_reason: { type: claude.mode === "budget" ? "budget_reached" : "end_turn" } }];
    return json({ id: s.id });
  }
  if (p.endsWith("/events/stream")) {
    const s = claude.sessions.find(x => p.includes(x.id)); res.writeHead(200, { "content-type": "text/event-stream" }); res.flushHeaders();
    if (claude.drops-- > 0) { setTimeout(() => { s.events.push(...s.end); res.destroy(); }, 60); return; } // the end arrives while the stream is down
    setTimeout(() => { for (const e of s.end) { if (!s.events.includes(e)) s.events.push(e); res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`); } }, 60); return;
  }
  if (p.endsWith("/events")) return json({ data: claude.sessions.find(x => p.includes(x.id)).events, next_page: null });
  // An agent writing a document: first reads what others wrote, if there is anything.
  const last = b.messages.at(-1).content, first = String(b.messages[0].content); claude.seen.push(typeof last === "string" ? last : JSON.stringify(last));
  const done = claude.mode !== "cutoff", asks = typeof last === "string" && first.includes("read_team_output"), tid = Number(first.match(/^- (\d+):/m)?.[1]);
  const block = asks ? { type: "tool_use", id: "tu", name: "read_team_output", input: {} } : { type: "text", text: "" };
  const delta = asks ? { type: "input_json_delta", partial_json: JSON.stringify({ task_id: tid }) } : { type: "text_delta", text: "SPOKEN: Stories are ready.\n\n# Stories\n\nCandidates need a stage field." };
  res.writeHead(200, { "content-type": "text/event-stream" });
  const ev = (type: string, d: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
  ev("message_start", { message: { id: "m", type: "message", role: "assistant", model: b.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
  ev("content_block_start", { index: 0, content_block: block }); ev("content_block_delta", { index: 0, delta }); ev("content_block_stop", { index: 0 });
  ev("message_delta", { delta: { stop_reason: asks ? "tool_use" : done ? "end_turn" : "max_tokens", stop_sequence: null }, usage: { output_tokens: 1 } }); ev("message_stop", {}); res.end();
});

Object.assign(process.env, { ANTHROPIC_BASE_URL: await listen(api), ANTHROPIC_API_KEY: "test", MUSTER_DATA_DIR: join(tmp, "data"), MUSTER_BUILD_RETRY_MS: "10", MUSTER_SITE_POLL_MS: "10", MUSTER_BUILD_REPO: "https://github.com/acme/crm/", MUSTER_GITHUB_TOKEN: "" });
process.env.MUSTER_GITHUB_API = process.env.MUSTER_GITHUB_HOST = await listen(github);
const { canBuild } = await import("./meet/github.js");
const { Muster } = await import("./meet/brain.js");
const store = await import("./meet/store.js");
assert.ok(!canBuild()); process.env.MUSTER_GITHUB_TOKEN = KEY; assert.ok(canBuild());

const m = store.createMeeting("Recruitment CRM", "Use made-up candidates.");
const muster: any = new Muster({ m, occupied: () => false, line: (kind: any, who: string, text: string) => { const l = { id: m.nextId++, at: Date.now(), who, kind, team: false, text }; m.lines.push(l); return l; }, speak() {}, hush() {}, sync() {}, sendOutput() {}, askApproval() {} });
const until = async (what: string, f: () => unknown) => { for (let i = 0; i < 800; i++) { if (f()) return; await new Promise(ok => setTimeout(ok, 10)); } throw new Error(`Timed out waiting for: ${what}. ${JSON.stringify([m.tasks, m.site]).slice(0, 1500)}`); };
const plan = (list: object[]) => { const p = muster.propose("A working CRM", list); muster.agree(p.id, "Dana"); return m.tasks.slice(-list.length); };

const [dev, ba] = plan([
  { agent_id: "software-engineering", task: "Build the candidate list", deliverable: "Working app", build: true },
  { agent_id: "business-analysis", task: "Write the stories", deliverable: "Stories", build: false },
]);
assert.match(dev.step!, /waiting for the documents/);
await until("the build", () => dev.status === "review");
assert.equal(ba.build, undefined);
const s1 = claude.sessions[0];
assert.match(s1.team, /Candidates need a stage field/); assert.match(s1.team, /made-up candidates/);
assert.deepEqual(s1.body.budget, { type: "limit", max_list_cost: { amount: "1000", currency: "USD" } });
assert.equal(claude.files.size, 2, "the uploaded copies are removed, only the outputs stay");
assert.match(dev.output, /# Candidate list[\s\S]*2 files changed in \[pull request 1\]/); assert.match(dev.spoken, /candidate list works/);
const sha = m.site!.sha, branch = `muster/${m.id}`;
assert.equal(git(bare, "rev-parse", branch), sha);
assert.equal(git(bare, "log", "--format=%an <%ae>", `main..${branch}`), "owner <7+owner@users.noreply.github.com>"); // one commit, by the key's owner
assert.equal(git(bare, "ls-tree", "--name-only", "main"), "README.md");
assert.equal(hub.refused, 0);
console.log("✓ builds after the documents are done, survives a dropped connection, and saves to a branch, never to main");

await assert.rejects(muster.delivery.goLive(sha, "Dana"), /preview has to work/);
hub.sites.set(sha, { state: "success", environment_url: "https://preview.example" });
await until("the preview", () => m.site!.preview === "ready"); assert.equal(m.site!.previewUrl, "https://preview.example");
muster.review(dev.id, false, "Add a search box", "Dana");
await assert.rejects(muster.delivery.goLive(sha, "Dana"), /still building/);
await until("version 2", () => dev.status === "review");
assert.equal(claude.sessions[1].had, `version ${s1.id}`); assert.match(claude.sessions[1].body.initial_events[0].description, /Add a search box/);
assert.equal(claude.agents, 1); assert.equal(hub.pulls.length, 1);
const sha2 = m.site!.sha; assert.notEqual(sha2, sha);
hub.sites.set(sha2, { state: "success", environment_url: "https://preview2.example" });
await until("preview 2", () => m.site!.preview === "ready");
await assert.rejects(muster.delivery.goLive(sha, "Dana"), /newer version/);
await muster.delivery.goLive(sha2, "Dana");
assert.equal(hub.merged[0].sha, sha2); assert.equal(m.site!.live!.state, "waiting");
hub.sites.set(m.site!.live!.sha, { state: "success", environment_url: "https://live.example" });
await until("live", () => m.site!.live!.state === "ready"); assert.equal(m.site!.live!.url, "https://live.example");
await assert.rejects(muster.delivery.goLive(sha2, "Dana"), /nothing waiting/);
console.log("✓ sent-back work builds on the last version; only the version people saw can go live, and only once");

claude.mode = "workflow"; let [t] = plan([{ agent_id: "software-engineering", task: "x", deliverable: "y", build: true }]);
await until("a refusal", () => t.status === "failed"); assert.match(t.error!, /automation files/); assert.equal(t.sessionId, undefined);
claude.mode = "budget"; muster.retry(t.id, "Dana");
await until("the cap", () => t.status === "failed"); assert.match(t.error!, /US\$10 spending cap/);
claude.mode = "good"; process.env.MUSTER_GITHUB_API += "/broken"; const before = claude.sessions.length; muster.retry(t.id, "Dana");
await until("a GitHub error", () => t.status === "failed"); assert.match(t.error!, /GitHub/); assert.equal(claude.sessions.length, before, "nothing is spent when GitHub can't be reached");
process.env.MUSTER_GITHUB_API = process.env.MUSTER_GITHUB_HOST; hub.private = false; muster.retry(t.id, "Dana");
await until("public repo refused", () => t.status === "failed"); assert.match(t.error!, /is public/); hub.private = true;
muster.retry(t.id, "Dana"); await until("a new branch", () => t.status === "review");
assert.equal(m.site!.branch, `${branch}-2`); assert.equal(hub.pulls.length, 2);
// A build whose workspace finished while the server was down is picked up, not paid for twice.
const count = claude.sessions.length; t.status = "interrupted"; t.sessionId = claude.sessions.at(-1).id; git(bare, "update-ref", "-d", `refs/heads/${branch}-2`);
muster.retry(t.id, "Dana"); await until("picked up", () => t.status === "review"); assert.equal(claude.sessions.length, count);
console.log("✓ refuses workflow files and public repositories, stops at the cap, and picks up finished work");

[t] = plan([{ agent_id: "testing", task: "Test it", deliverable: "Report" }]);
await until("a document", () => t.status === "review"); assert.ok(claude.seen.at(-1)!.includes("Candidate list") || claude.seen.at(-1)!.includes("stage field"));
const made = claude.seen.length, [app, guide] = plan([
  { agent_id: "software-engineering", task: "x", deliverable: "App", build: true },
  { agent_id: "testing", task: "Write the guide", deliverable: "Guide", builds_on: [1] },
]);
await until("waiting for the build", () => /waiting for/.test(guide.step ?? "")); assert.equal(claude.seen.length, made);
await until("the guide", () => guide.status === "review"); assert.equal(app.status, "review");
// This stand-in can't do the traceability check, so it has to say so and leave the work alone.
await until("a failed check", () => m.traces.some(x => x.from === app.id && x.to === guide.id && x.state === "failed"));
assert.throws(() => muster.propose("x", [{ agent_id: "testing", task: "x", deliverable: "y", builds_on: [1] }]), /entries before it/);
console.log("✓ work made from a build waits for it, and a check that fails says so");
claude.mode = "cutoff"; [t] = plan([{ agent_id: "testing", task: "Test it", deliverable: "Report" }]);
await until("a cut-off", () => t.status === "failed"); assert.match(t.error!, /cut off/);
assert.ok(!readFileSync(join(tmp, "data/logs/audit.jsonl"), "utf8").includes(KEY)); store.flush();
assert.ok(!readFileSync(join(tmp, "data/meetings", `${m.id}.json`), "utf8").includes(KEY));

const { requestApproval, resolveApproval } = await import("./approvals.js");
let heard = ""; const a = requestApproval({ agentId: "testing", tool: { serverId: "x", name: "t", exposedName: "x__t", description: "", inputSchema: {}, risk: "write" }, input: {}, reason: "", notifier: { say: async () => {}, askApproval: async () => {} }, requestedBy: "x", settled: r => { heard = r; } });
await resolveApproval(a.id, false, "Dana"); assert.match(heard, /REJECTED by Dana/);
console.log("✓ agents read each other's work, cut-off work is reported, and decisions reach the agent\nAll build tests passed.");
process.exit(0);
