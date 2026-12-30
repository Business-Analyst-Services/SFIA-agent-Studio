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

| # | Given | Then | Priority | Status |
|---|---|---|---|---|
| 1 | A signed contract | A checklist is created | Must | To confirm |
| 2 | All items are ticked | The manager is told | Should | Draft |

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

function muster(prompt: string, result: string | null): Block[] {
  const lines = prompt.match(/<transcript>\n([\s\S]*?)\n<\/transcript>/)?.[1].split("\n").filter(l => /^\[\d\d:\d\d\] (?!\(|Muster:)/.test(l)) ?? [];
  const last = lines.at(-1) ?? "", who = last.match(/\] (.*?)(?: \(team\))?(?: \[typed\])?:/)?.[1] ?? "";
  if (/All the agents have finished/.test(prompt)) return [text("Everything is ready on screen. Have a look and tell me what to change.")];
  if (result?.startsWith("The plan is on screen")) return [text("I'd bring in two business analysts and a tester. Does the room agree?")];
  if (result?.startsWith("The agents are joining")) return [text("Righto, they're on their way in now.")];
  if (result) return [text(result.startsWith("Not allowed") ? "I need someone from the team to agree that." : "Done.")];
  if (/join us|called? you in/i.test(last) || /pressed the button to call you in/.test(prompt)) return [text("G'day everyone, thanks for having me. What do you need by the end of this meeting?")];
  if (/onboarding/i.test(last)) return [toolUse("propose_plan", { goal: "A new starter onboarding flow the team can build from.", assignments: [
    { agent_id: "business-analysis", task: "Write the user story for the onboarding checklist, with acceptance criteria.", deliverable: "User story" },
    { agent_id: "business-analysis", task: "Map the onboarding steps from signed contract to end of week one.", deliverable: "Process map" },
    { agent_id: "testing", task: "Write test scenarios for the onboarding checklist.", deliverable: "Test scenarios" },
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
