# Muster: the SFIA IT helper

Muster is a cheerful, slightly over-eager assistant (an original character, a friendly kelpie: the Australian working dog that musters the mob) that sits in Slack, Microsoft Teams, Gmail and any web page. It works out which SFIA 9 skills a request needs, calls in the matching role agents from `../agents`, and reports back. Agents use MCP tools to do real work, within limits set by their SFIA level of responsibility.

```
 Slack ─┐                    ┌─ service-operations agent ─┐
 Teams ─┤                    ├─ solution-architecture     ├─ MCP tools (Jira, GitHub, ServiceNow, …)
 Gmail ─┼──► Muster (persona,  ─┼─ security-operations       │    gated by SFIA level:
 Web   ─┘    router, memory) └─ …75 role agents           ┘    read → write → destructive
                  │                                              │
                  └───────── approvals (buttons / "approve id") ◄┘   audit log: logs/audit.jsonl
```

## How it decides what to do on its own

Each agent has an SFIA level (default 4, set per agent in `config/autonomy.json`). Every MCP tool is classed as **read**, **write** or **destructive** from its MCP annotations, or from its name if it has none. Unknown tools count as writes.

| SFIA level | Read | Write | Destructive (delete, send, deploy, pay) |
|---|---|---|---|
| 1 Follow | ask | no | no |
| 2 Assist | auto | no | no |
| 3 Apply | auto | ask | no |
| 4 Enable | auto | ask | ask |
| 5–7 | auto | auto | ask |

Destructive actions always need a person. When approval is needed, Muster posts the action with Approve and Reject buttons (Slack, Teams, web) or asks for an `approve <id>` reply (email, or any channel). Once approved, the action runs and the result goes back to the original thread. Every delegation, tool call and approval is written to `logs/audit.jsonl`.

## Quick start

```bash
cd assistant
cp .env.example .env        # add ANTHROPIC_API_KEY at minimum
npm install
npm test                    # offline self-test, no keys needed
npm run dev                 # http://localhost:3000, click Muster in the corner
```

Agents are read from the repo's `agents/` folder. Regenerate them at another level with `python3 ../scripts/build_agents.py --level 5`.

## Meetings: the call Muster joins

`/meet` is a video meeting app with Muster in it. People join by link with video, audio, screen sharing, captions and chat. Try it without any keys: `npm run demo`, then open http://localhost:3000/meet (Muster follows a script there; it isn't thinking).

1. **Call Muster.** Muster hears the meeting but stays quiet until someone says "Muster, join us" (or presses the button). After that, people can answer it without saying its name. "Muster, stop" or the button cuts it off.
2. **Agree a plan.** Muster works from the team notes and the conversation, then puts a plan on screen: which of the 75 agents to bring in, one task each. If a kind of agent is needed twice, each copy gets its own name. Nothing starts until a team member says yes or presses *Agree and start*. The server checks this; it isn't left to the model.
3. **Agents join.** Each one appears as a participant, does its task, and presents it out loud. The room approves the work or sends it back with a comment.
4. **After the meeting.** Agents carry on when the call ends. The same link becomes the meeting's record, with the summary, transcript and work to review.

**Does the work line up?** When one piece of work is made from another (a design from requirements, tests from a design), the later agent waits for the earlier one and has to deal with every item in it. When it finishes, the app fills in a traceability matrix: each item down the side, each later deliverable across the top, marked Covered, Partial, Missing, Not aligned (the two say different things) or n/a, with what to fix and the evidence. Every deliverable is traced to the ones it was made from and to where the chain started, so requirements are followed all the way through. It also lists extras that nothing earlier asked for.

- It is checked again whenever either side changes. Muster tells the room about the gaps, and **Send back** starts with them filled in. Gaps don't block approval; the room decides.
- **Check it** on the *Plan and work* panel, or asking Muster, does the same for finished work that wasn't planned as a chain, including past meetings. It compares everything with the first deliverable.
- Claude judges each item, then `src/meet/trace.ts` checks that answer: the quoted words must really be in the work, and every numbered item must be accounted for. Anything that fails shows as **To confirm**, never as Covered. It can still misjudge meaning, so read the evidence before you approve.
- For a build, it checks the agent's write-up, not the code. Each check is an extra call to Muster's model with both pieces of work in it, so longer chains cost more and take longer.

**How the work is laid out.** Each agent writes to the format of the output it is handing over: a details line, headline tiles, tables with coloured statuses, flows, boards, scenarios and callouts. `data/output-formats.json` holds the shape of 500 outputs across the 75 agents. It was made from the output mockups deck with `scripts/extract_output_formats.py`, which leaves out the deck's made-up content. `src/meet/formats.ts` tells an agent how to write the blocks, and `public/meet/md.js` draws them. An output is still plain Markdown when downloaded.

**Who can do what.** People with `MUSTER_TEAM_CODE` can start meetings, let guests in, agree plans and approve work. Everyone else is a guest who waits to be let in. Guests can talk to Muster, but can't approve anything. Names are typed in, not verified, so approvals rest on keeping the team code within the team.

**Speech.** Each person's browser turns their own speech into text (use Chrome or Edge; Safari has not been tested). Chrome sends that audio to Google to do it. Firefox users can be seen and heard, but have to type to Muster.

**Limits.** Up to 8 people, because video goes directly between browsers. Run one copy of the server only: live meetings are held in its memory. A restart drops calls for a few seconds, then browsers reconnect; agents that were working stop, and a team member can start them again. Pending requests to use an outside tool are lost on restart. Meetings are kept until someone deletes the files in `MUSTER_DATA_DIR/meetings`. Apart from builds, there is no spend cap in the app, so set one in the Claude Console.

**Models.** Muster uses `MUSTER_MEET_MODEL` (default `claude-opus-5-6`, which needs 30-day data retention on your Claude account), and agents use `MUSTER_AGENT_MODEL`. If a safety check declines a request, the API retries it on a fallback model.

### Muster in Teams and Google Meet

Start a meeting on `/meet` with a Teams or Google Meet link, and Muster joins that call as a guest through [Recall.ai](https://docs.recall.ai). Set `RECALL_API_KEY`, `RECALL_REGION` and a voice key (`MINIMAX_API_KEY`, or the ElevenLabs pair).

1. **Let it in.** Teams holds outside bots in the lobby by default, so someone in the call has to admit Muster. A company's IT team can block outside bots altogether.
2. **Talk to it.** It works as in Muster's own meetings, and people can also type to it in the call's chat. Its video tile shows Muster, the plan and the crew. Agents speak through the same guest.
3. **Keep the `/meet` page open.** The team agrees plans, approves work and shares Muster's screen there. People in the call are treated as guests until a team member allows them on the People panel, because names in a call aren't verified. A meeting room device counts as one person.
4. **When the call ends**, Muster leaves and the page becomes the record. If someone removes Muster, the page can send it back.

What people say goes to Recall.ai to be written down (English only; outside the EU region this happens in the US). Muster asks Recall.ai to keep no recording. The transcript is kept here with the meeting. Muster says in the call's chat that it is listening, but the chat can be closed to guests, so tell people yourself too.

How it works: the bot opens `/meet/<id>/stage` and streams that page as its camera and microphone; what people say arrives at `/api/meet/<id>/recall`. Both need a key made for that one meeting. Tests use a stand-in for Recall.ai (`src/fake-recall.ts`).

### Building software

With a GitHub repository connected, agents can build working software as well as write documents. Muster marks those tasks as builds in its plan.

1. **Set it up.** Make a **private** GitHub repository with a README. Create a fine-grained token for that repository only (Contents: read and write, Pull requests: read and write, Deployments: read) and set `MUSTER_GITHUB_TOKEN` and `MUSTER_BUILD_REPO`. Import the repository into Vercel under the same GitHub account, and connect a Neon database to it.
2. **An agent builds.** It works in a private workspace hosted by Anthropic (Claude Managed Agents, beta), starting from the project's code, the notes, the transcript and the other agents' documents. It has to run tests, a type check and a production build, and a separate check grades the result.
3. **The code is saved.** This server puts the work on a `muster/<meeting>` branch as one commit and opens a pull request. Vercel builds a preview, and the link appears on the meeting page.
4. **A person puts it live.** A team member presses **Go live**. That merges exactly the version on the preview, and the page says it is live only once the hosting service reports that. Muster and the agents can't do this step, by voice or otherwise.

**What keeps it safe.** The workspace holds no keys and can only reach package registries. Only this server has the GitHub token, and it refuses public repositories, changes to `.github/workflows`, and work that doesn't start from the current code. For a hard stop outside this app too, protect the main branch in GitHub.

**Cost.** Each build stops at `MUSTER_BUILD_CAP_USD` (default 10, at list price). Sending work back starts a new build with its own cap.

**Limits.** Builds run one at a time. Agents can't read Vercel's build logs, so if a preview fails, paste the error in when you send the work back. If two meetings change the same code, the second may not merge. A preview's address may ask people to sign in to Vercel. Build workspaces, including the meeting's transcript, stay in your Claude Console until you delete them. A restart stops a build here, but **Start again** picks up the same workspace. Going live needs `DATABASE_URL` set for Vercel's Production environment too.

`src/build-selftest.ts` tests this with stand-ins for Claude, GitHub and Vercel, and real git.

### Put it online

[`render.yaml`](../render.yaml) sets everything up on Render: choose **New > Blueprint**, pick this repository, and fill in the values it asks for. Any host that runs one always-on container with WebSockets, HTTPS and a persistent disk works too. Browsers only allow cameras and microphones over HTTPS.

## Connect the channels

Each channel starts automatically once its variables are set in `.env`.

| Channel | Setup |
|---|---|
| **Web** | Already on. Embed on any intranet page: `<script src="https://HOST/muster.js" data-api="https://HOST" data-token="MUSTER_WEB_TOKEN" data-user="Name" defer></script>` |
| **Slack** | Create an app from `manifests/slack-app.yaml`, install it, then set `SLACK_BOT_TOKEN` (xoxb-), `SLACK_APP_TOKEN` (xapp-, connections:write) and `SLACK_SIGNING_SECRET`. Mention `@Muster` in a channel or DM it. Uses Socket Mode, so no public URL is needed. |
| **Teams** | Create an Azure Bot (single tenant) with messaging endpoint `https://HOST/api/messages`. Set `MICROSOFT_APP_ID`, `MICROSOFT_APP_PASSWORD`, `MICROSOFT_APP_TENANT_ID`. Fill the app id into `manifests/teams-manifest.json`, add two icons, zip the three files and upload the app in Teams. |
| **Gmail** | Create a Google OAuth client with the `gmail.modify` and `gmail.compose` scopes and get a refresh token for Muster's mailbox. Add a Gmail filter that labels incoming requests `Ask-Muster`. Muster replies as **drafts** by default. Set `GMAIL_REPLY_MODE=send` to let it reply itself. |
| **Jira Service Management, ServiceNow, others** | Set `MUSTER_WEBHOOK_TOKEN`, then have the tool `POST /api/webhook` with `{source, conversationId, user, text, callbackUrl}`. The reply comes back in the response; approvals and later updates are POSTed to `callbackUrl`. Ready-made Jira Automation and ServiceNow snippets are on the site's Integrate page. |
| **Outlook / M365 mail** | Not built yet. Use Teams, or forward to the Gmail mailbox. A Microsoft Graph adapter would follow the Gmail one (`src/channels/gmail.ts`). |

Browser access from other sites (such as the GitHub Pages demo's live mode) needs their address in `MUSTER_ALLOWED_ORIGINS`.

## Industry domain packs

Set `MUSTER_DOMAIN` (for example `healthcare`, `insurance`, `law-enforcement`) to load a pack from `../data/domains.json`. Muster and each agent are told the industry's systems of record and their rules; agents get MCP access only to the systems listed for their role; and each system's cap is enforced before the agent's SFIA level. A read-only system (such as a healthcare EMR or a police records system) can never be written to by any agent, and any write to a system of record always needs a person's approval. Add one MCP server per system in `config/mcp-servers.json`, keyed by the system's id.

## Connect tools (MCP)

`config/mcp-servers.json` holds connection details for MCP servers in the catalogue (`../data/mcp-catalog.json`). Set `"enabled": true` and add the token to `.env`. Agents only see servers recommended for their role (`../data/mcp-map.json`) **and** enabled here. Both remote (Streamable HTTP) and local (stdio) servers work. Check each URL against the vendor's docs before enabling.

## Deploy

```bash
# from the repo root
docker build -f assistant/Dockerfile -t muster .
docker run --env-file assistant/.env -p 3000:3000 muster
```

Any container host works (Azure App Service, AWS App Runner, Fly.io, Cloud Run). Teams needs a public HTTPS URL; Slack and Gmail don't.

## Files

| Path | Purpose |
|---|---|
| `src/persona.ts` | Muster's personality and operating rules |
| `src/muster.ts` | Conversation memory and routing to agents (the `delegate` tool) |
| `src/agent-runner.ts` | Runs one SFIA agent with its MCP tools and approval gates |
| `src/autonomy.ts`, `config/autonomy.json` | SFIA level → what runs automatically |
| `src/mcp.ts`, `config/mcp-servers.json` | MCP connections and tool risk classes |
| `src/approvals.ts` | Pending actions and their approval or rejection |
| `src/channels/*` | Web, webhook, Slack, Teams and Gmail adapters |
| `src/meet/*`, `public/meet/*` | The meeting room: call set-up, Muster in the call, saved meetings, and the page itself |
| `src/meet/trace.ts` | The traceability matrix between deliverables |
| `src/meet/external.ts`, `public/meet/stage.*` | Muster in Teams and Google Meet: the Recall.ai bot, and the page it shows |
| `src/meet/builder.ts`, `github.ts`, `delivery.ts` | Building software: the agent's workspace, the repository, previews and going live |
| `src/demo.ts`, `src/fake-claude.ts` | A scripted stand-in for Claude, for tests and offline demos |
| `public/muster.js` | Embeddable web widget with the Muster character |

## Limits to know

- Conversation memory and pending approvals are held in memory, so a restart clears them. For production, move both to Redis or a database.
- Classifying tools by name is a fallback. Prefer MCP servers that publish `readOnlyHint` and `destructiveHint` annotations, and test each server read-only first.
- Content from emails, tickets and tool results is treated as data, but prompt injection is a real risk for an autonomous agent. Keep write-capable agents at level 3–4 until you've watched them work.
- Muster is an original character. It is not affiliated with Microsoft or its Office Assistant.
