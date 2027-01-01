// Offline test of output layouts: every agent has formats, and the page draws the blocks safely. Run: npm test
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ASSISTANT_ROOT, loadCatalog } from "./catalog.js";
import { formatGuide } from "./meet/formats.js";

for (const id of loadCatalog().agents.keys()) assert.ok(formatGuide(id).includes("### Your output formats"), id);
assert.match(formatGuide("business-analysis"), /User stories with acceptance criteria \(Backlog\).*Priority \[status\]/);
assert.ok(!/atlas|example co/i.test(readFileSync(join(ASSISTANT_ROOT, "../data/output-formats.json"), "utf8")), "the deck's made-up content must stay out");
console.log("✓ every agent has its own output formats, without the mockups' made-up content");

const page = vm.createContext({});
vm.runInContext(readFileSync(join(ASSISTANT_ROOT, "public/meet/md.js"), "utf8"), page);
const md = (s: string) => vm.runInContext(`md(${JSON.stringify(s)})`, page) as string;
const F = "```";

const head = md("# Plan\n\nStatus: Draft\nOwner: Dana | Version: 0.1\n\nHello");
assert.match(head, /<div class="title"><h2>Plan<\/h2><span class="pill amber">Draft<\/span><\/div><p class="about"><span><b>Owner<\/b> Dana<\/span>/);
assert.match(head, /<p>Hello<\/p>$/);
assert.equal(md("# Plan\n\nNote: this is prose"), "<h2>Plan</h2><p>Note: this is prose</p>");
const table = md("| Item | Status |\n|---|---|\n| High street | Not met |\n| B | Met |\n| C | Partly met |\n| D | Something else |");
assert.match(table, /<td>High street<\/td><td><span class="pill red">Not met/);
assert.match(table, /green">Met.*amber">Partly met.*grey">Something else/);
const matrix = md("| Requirement | Design | Notes |\n|---|---|---|\n| R-01 | Covered | High street |\n| R-02 | **Missing** | Low |\n| R-03 | n/a | |");
assert.match(matrix, /green">Covered.*<td>High street<\/td>.*red">Missing.*<td>Low<\/td>.*grey">n\/a/);
assert.match(md("| Item | Design | Tests |\n|---|---|---|\n| R-01 | Covered | Not aligned |\n| R-02 | Checking | To confirm |"), /green">Covered.*red">Not aligned.*grey">Checking.*amber">To confirm/);
assert.match(md(`${F}tiles\nOpen | 6 | two are high\n${F}`), /<small>Open<\/small><b>6<\/b><span>two are high<\/span>/);
const flow = md(`${F}flow\nStart: Signed\nTicked?\n- No: remind\nEnd: Ready\n${F}`);
assert.match(flow, /<li class="start">.*<li class="decide"><div>Ticked\?<ul><li><strong>No:<\/strong> remind<\/li><\/ul><\/div><\/li><li class="end">/);
assert.match(md("> [!CAUTION]\n> No owner"), /<div class="callout caution"><b>Risk<\/b><span>No owner<\/span>/);
assert.match(md("> plain quote"), /^<blockquote>/);
assert.match(md(`${F}ts\nconst a = 1;\n${F}`), /^<pre><code>const a/);
assert.match(md(`${F}constructor\nx\n${F}`), /^<pre><code>x/);
const evil = "<img src=x onerror=alert(1)>";
for (const s of [`# T\nStatus: ${evil}\nOwner: ${evil}`, `${F}tiles\n${evil} | ${evil} | ${evil}\n${F}`, `${F}board\n${evil} | ${evil}\n${F}`, `${F}flow\nStart: ${evil}\n${evil}?\n- ${evil}: ${evil}\n${F}`,
  `${F}gherkin\nGiven ${evil}\n${F}`, `${F}diff\n+${evil}\n-${evil}\n${evil}\n${F}`, `> [!NOTE]\n> ${evil}`, `| Status |\n|---|\n| <img src=x> |`]) assert.ok(!md(s).includes("<img"), s);
console.log("✓ draws titles, tiles, flows, boards, callouts and coloured statuses, and never an output's own HTML\nAll format tests passed.");
