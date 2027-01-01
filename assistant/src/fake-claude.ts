// A stand-in for the Claude API, for tests and offline demos. It plays one scripted meeting; it does not think.
// Demo: npm run demo   (then open http://localhost:3000/meet)
import http from "node:http";

interface Block { type: string; text?: string; id?: string; name?: string; input?: unknown }
const toolUse = (name: string, input: unknown): Block => ({ type: "tool_use", id: `tu_${Math.random().toString(36).slice(2)}`, name, input });
const text = (t: string): Block => ({ type: "text", text: t });

const OUTPUT = `SPOKEN: I've drafted the work with acceptance criteria. Please check the open question on who sends the welcome email.

# New starter onboarding
Status: Draft
Owner: To confirm | Version: 0.1

As a **new starter**, I want one checklist, so that I know what to do on day one.

\`\`\`tiles
Steps | 4 | contract to day one
Open questions | 2 | need the room
\`\`\`

## How it works

\`\`\`flow
Start: Contract signed
Checklist created
All items ticked?
- No: remind the owner
- Yes: tell the manager
End: Starter is ready
\`\`\`

## Acceptance criteria

| ID | Given | Then | Priority | Status |
|---|---|---|---|---|
| R-01 | A signed contract | A checklist is created | Must | To confirm |
| R-02 | All items are ticked | The manager is told within one day | Must | Draft |
| R-03 | A starter has left | The checklist is archived | Could | Draft |

\`\`\`gherkin
Scenario: Checklist is created
  Given a contract is signed
  Then a checklist is created
\`\`\`

> [!WARNING]
> Nobody owns the welcome email yet, so day one could be missed.

## Open questions

- Who sends the welcome email?
- <img src=x onerror="window.hacked=1"> stays as plain text`;

const STEPS = `SPOKEN: I've mapped the steps from the user story. Please check who archives the checklist.

# Onboarding process map
Status: Draft

| ID | Step | Traces to |
|---|---|---|
| S-01 | HR creates the checklist when the contract is signed | R-01 |
| S-02 | The system tells the manager within one day | R-02 |
| S-03 | HR orders a desk plant | |`;

const TESTS = `SPOKEN: I've written two scenarios for the user story. Please check the timing for telling the manager.

# Test scenarios
Status: Draft

| ID | Scenario | Traces to |
|---|---|---|
| T-01 | Signing a contract creates a checklist | R-01, S-01 |
| T-02 | The manager is told within five days | R-02, S-02 |`;

/** Scripted answers for the traceability check: what each later piece of work does about R-01 to R-03, or S-01 to S-03. */
function trace(prompt: string): string {
  const items = [...prompt.matchAll(/^(\d+)\. (\w-\d+)/gm)].map(x => ({ n: Number(x[1]), ref: x[2] })), tests = /<later title="Test/.test(prompt);
  const row = (status: string, ids: string[] = [], quote = "", found = "", fix = "") => ({ status, match_refs: ids, match_quote: quote, found, fix });
  const say: Record<string, ReturnType<typeof row>> = tests ? {
    "R-01": row("covered", ["T-01"], "Signing a contract creates a checklist", "Tests that signing makes a checklist."),
    "R-02": row("conflict", ["T-02"], "told within five days", "Tests for five days.", "The story says one day and the test says five. Change T-02 to one day."),
    "R-03": row("missing", [], "", "", "Add a scenario for archiving the checklist when a starter leaves."),
    "S-01": row("covered", ["T-01"], "creates a checklist", "Tests the checklist step."), "S-02": row("conflict", ["T-02"], "within five days", "Tests for five days.", "The step says one day."),
    "S-03": row("n/a", [], "", "", "Ordering a plant is not something to test."),
  } : {
    "R-01": row("covered", ["S-01"], "creates the checklist when the contract is signed", "HR creates the checklist."), "R-02": row("covered", ["S-02"], "tells the manager within one day", "The system tells the manager."),
    "R-03": row("missing", [], "", "", "Add a step for archiving the checklist."),
  };
  return JSON.stringify({ rows: items.map(i => ({ n: i.n, ...(say[i.ref] ?? row("missing")) })), extras: tests ? [] : [{ ref: "S-03", item: "Order a desk plant", quote: "HR orders a desk plant" }] });
}
const traceItems = (prompt: string) => JSON.stringify({ items: [...prompt.matchAll(/^\| (\w-\d+) \| (.+?) \|(.*)$/gm)].map(x => ({ ref: x[1], item: x[1][0] === "R" ? x[3].split("|")[0].trim() : x[2], priority: x[3].match(/Must|Should|Could/)?.[0] ?? "", quote: x[2] })) });

function muster(prompt: string, result: string | null): Block[] {
  const lines = prompt.match(/<transcript>\n([\s\S]*?)\n<\/transcript>/)?.[1].split("\n").filter(l => /^\[\d\d:\d\d\] (?!\(|Muster:)/.test(l)) ?? [];
  const last = lines.at(-1) ?? "", who = last.match(/\] (.*?)(?: \(team\))?(?: \[typed\])?:/)?.[1] ?? "";
  if (/All the agents have finished/.test(prompt)) return [text("Everything is ready on screen. Have a look and tell me what to change.")];
  if (result?.startsWith("The plan is on screen")) return [text("I'd bring in two business analysts and a tester. Does the room agree?")];
  if (result?.startsWith("The agents are joining")) return [text("Righto, they're on their way in now.")];
  if (result) return [text(result.startsWith("Not allowed") ? "I need someone from the team to agree that." : "Done.")];
  if (/join us|called? you in/i.test(last) || /pressed the button to call you in/.test(prompt)) return [text("G'day everyone, thanks for having me. What do you need by the end of this meeting?")];
  if (/onboarding/i.test(last)) return [toolUse("propose_plan", { goal: "A new starter onboarding flow the team can build from.", assignments: [
    { agent_id: "business-analysis", task: "Write the user story for the onboarding checklist, with acceptance criteria.", deliverable: "User story", builds_on: [], builds_on_tasks: [] },
    { agent_id: "business-analysis", task: "Map the onboarding steps from signed contract to end of week one.", deliverable: "Process map", builds_on: [1], builds_on_tasks: [] },
    { agent_id: "testing", task: "Write test scenarios for the onboarding checklist.", deliverable: "Test scenarios", builds_on: [1, 2], builds_on_tasks: [] },
  ] })];
  if (/\b(yes|agree|go ahead)\b/i.test(last)) return [toolUse("start_work", { agreed_by: who })];
  return [toolUse("stay_quiet", {})];
}

/** Sends a finished message the way the streaming API does. */
export function sendStream(res: http.ServerResponse, msg: { content: unknown[]; stop_reason: string | null }) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  const ev = (type: string, d: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
  ev("message_start", { message: { ...msg, content: [], stop_reason: null } });
  (msg.content as Block[]).forEach((b, index) => {
    ev("content_block_start", { index, content_block: b.type === "text" ? { type: "text", text: "" } : { ...b, input: {} } });
    if (b.type === "text") for (const w of b.text!.match(/\S+\s*/g) ?? []) ev("content_block_delta", { index, delta: { type: "text_delta", text: w } });
    else ev("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } });
    ev("content_block_stop", { index });
  });
  ev("message_delta", { delta: { stop_reason: msg.stop_reason, stop_sequence: null }, usage: { output_tokens: 1 } });
  ev("message_stop", {});
  res.end();
}

export function fakeClaude(agentDelayMs = 0) {
  const seen: string[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", c => (body += c));
    req.on("end", () => {
      const r = JSON.parse(body);
      const sys: string = typeof r.system === "string" ? r.system : (r.system ?? []).map((b: Block) => b.text).join("");
      const flat = (c: unknown): string => typeof c === "string" ? c : (c as { text?: string; content?: string }[]).map(b => b.text ?? b.content ?? "").join("\n");
      const first = flat(r.messages[0].content), lastMsg = r.messages.at(-1);
      const result = r.messages.length > 1 ? flat(lastMsg.content) : null;
      let content: Block[], delay = 0;
      if (sys.startsWith("You are Muster, an AI teammate")) { content = muster(first, result); seen.push(first); }
      else if (sys.startsWith("You write the record")) content = [text("## What was agreed\n\nBuild the onboarding flow.\n\n## Work done\n\n- User story, approved\n\n## Work left\n\n- Test scenarios, waiting for review")];
      else if (sys.startsWith("You list what a piece of work")) { content = [text(traceItems(first))]; delay = agentDelayMs / 2; }
      else if (sys.startsWith("You check that a later piece")) { content = [text(trace(first))]; delay = agentDelayMs / 2; }
      else if (first.includes("Hand over: Test scenarios")) { content = [text(first.includes("What the room asked you to change") ? TESTS.replace("five days", "one day") : TESTS)]; delay = agentDelayMs; }
      else if (first.includes("Hand over: Process map")) { content = [text(STEPS)]; delay = agentDelayMs; }
      else { content = [text(first.includes("What the room asked you to change") ? OUTPUT.replace("I've drafted the work", "I've made your change") : OUTPUT)]; delay = agentDelayMs; }
      const stop = content.some(b => b.type === "tool_use") ? "tool_use" : "end_turn";
      const base = { id: "msg_fake", type: "message", role: "assistant", model: r.model, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
      setTimeout(() => {
        if (!r.stream) { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ ...base, content, stop_reason: stop })); return; }
        sendStream(res, { ...base, content, stop_reason: stop });
      }, delay);
    });
  });
  return { server, seen, listen: () => new Promise<number>(ok => server.listen(0, "127.0.0.1", () => ok((server.address() as { port: number }).port))) };
}
