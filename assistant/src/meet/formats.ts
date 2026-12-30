// How agents lay out their work, so the room can read it at a glance. public/meet/md.js draws these blocks.
// data/output-formats.json holds the shape of each agent's outputs, taken from the output mockups deck.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "../catalog.js";

interface OutputFormat { name: string; layout: string; badge: boolean; details: string[]; blocks: string[] }

const file = join(REPO_ROOT, "data/output-formats.json");
const formats: Record<string, OutputFormat[]> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};

const BLOCKS = `Write Markdown, and use these blocks. The app draws them; anything else shows as plain text.

- Title and details, always first. "Status" is a few words. Put only details you know on the third line, and leave the rest out:
# <title>
Status: Draft
Owner: <name> | Version: 0.1
- Tiles, for two to four headline numbers (label | value | short note):
\`\`\`tiles
Open items | 6 | 2 are high impact
\`\`\`
- Flow, for a process, system or data flow. One step per line, in order. A line ending in "?" is a decision, and the "- " lines under it are its branches:
\`\`\`flow
Start: Contract signed
Checklist created
All items ticked?
- No: remind the owner
- Yes: tell the manager
End: Starter is ready
\`\`\`
- Board, for workshop boards and visual designs, one card per line (title | what is on it):
\`\`\`board
Pain points | Three teams re-key the same data
\`\`\`
- Scenarios in a \`\`\`gherkin block. Code in a block that names its language, and changes to code in a \`\`\`diff block.
- Tables with short cells. In columns such as Status, Priority, Severity, Impact, Result or RAG, write one to three words; the app colours them.
- Callouts, at most two, one or two sentences each: "> [!NOTE]" for the next action, "> [!WARNING]" for something to watch, "> [!CAUTION]" for a serious risk or blocker, "> [!TIP]" for a recommendation. Put the text on the next line, starting with "> ".`;

const RULES = `Make it easy to read in a meeting:
- Lead with the answer. Put what the room must decide or check in a callout.
- Keep paragraphs under three sentences. Use at most six columns in a table, unless the format below has more.
- The format gives the shape only. Never make up a name, date, ticket number or measurement to fill it. Write "To confirm" in a cell the notes and transcript don't settle, and leave out tiles you have no numbers for.
- The room approves work, so never give your own work a status such as Approved.`;

/** What an agent is told about laying out its work. */
export function formatGuide(agentId: string): string {
  const own = formats[agentId] ?? [];
  const list = own.map(f => `- ${f.name} (${f.layout})${f.details.length ? `. Details: ${f.details.join(", ")}` : ""}. Order: ${f.blocks.join(" > ")}`).join("\n");
  return `## Layout\n${BLOCKS}\n\n${RULES}${list ? `\n\n### Your output formats\nFollow the one closest to what you are handing over: its order, headings and columns. Adapt headings that don't fit, and add or drop parts when the work needs it. "[status]" marks a coloured column. If none is close, choose the blocks that suit the work.\n${list}` : ""}`;
}
