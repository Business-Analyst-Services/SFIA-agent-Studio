// Offline test of the traceability matrix: answers that the documents don't bear out never count. Run: npm test
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.ANTHROPIC_API_KEY ??= "test"; process.env.MUSTER_DATA_DIR ??= mkdtempSync(join(tmpdir(), "muster-"));
const { settleItems, settleRows, traceMatrix, traceView } = await import("./meet/trace.js");
type Meeting = import("./meet/store.js").Meeting;

const earlier = "# Needs\n\n| ID | Need | Priority |\n|---|---|---|\n| R-01 | Search **clients** by name | Must |\n| R-02 | Log calls | Should |\n- P1 is urgent";
const items = settleItems({ items: [
  { ref: "R-01", item: "Search clients", priority: "Must", quote: "Search clients by name" },
  { ref: "R-09", item: "Invented", priority: "", quote: "export to fax" },
] }, earlier);
assert.deepEqual(items.map(x => x.ref), ["R-01", "R-02"]); // the invented one is dropped, the skipped one is added, and P1 isn't an item
assert.match(items[1].item, /Log calls/);

const later = "## Design\n\nC1 Client search looks up by name.\nC2 Call log.\nC3 Fax export.";
const row = { match_refs: ["C1"], match_quote: "looks up by name", found: "Search box", fix: "" };
const good = settleRows({ rows: [{ n: 1, status: "covered", ...row }], extras: [] }, items, later);
assert.deepEqual(good.rows.map(r => r.status), ["covered", "unsure"]); // no answer for item 2
assert.deepEqual(good.extras.map(r => [r.ref, r.status]), [["C2", "unsure"], ["C3", "unsure"]]);
const bad = settleRows({ rows: [{ n: 1, status: "covered", ...row, match_quote: "fuzzy search engine" }, { n: 2, status: "missing", match_refs: [], match_quote: "", found: "", fix: "Add it" }], extras: [{ ref: "C9", item: "Made up", quote: "telepathy" }, { ref: "C3", item: "Fax", quote: "Fax export" }] }, items, later);
assert.deepEqual(bad.rows.map(r => r.status), ["unsure", "missing"]);
assert.deepEqual(bad.extras.map(r => [r.ref, r.status]), [["C3", "extra"], ["C2", "unsure"]]);
console.log("✓ made-up matches don't count, and skipped items show up");

const task = (id: number, deliverable: string) => ({ id, name: `Agent ${id}`, deliverable, status: "review", output: "x" });
const m = { tasks: [task(1, "Needs | wants"), task(2, "Design"), task(3, "Design")], traces: [
  { from: 1, to: 2, state: "done", ...good }, { from: 1, to: 3, state: "failed", rows: [], extras: [], linked: [], error: "Try again." },
] } as unknown as Meeting;
const out = traceMatrix(m);
assert.match(out, /Status: Not complete/);
assert.match(out, /\| Item \| Priority \| Design \(Agent 2\) \| Design \(Agent 3\) \| Overall status \|/);
assert.match(out, /\| R-01 Search clients \| Must \| Covered \| Not checked \| To confirm \|/); // never "Covered" while a check is missing
assert.match(out, /Needs \/ wants/);
assert.equal(traceView(m)[1].error, "Try again.");
assert.equal(traceMatrix({ tasks: [], traces: [] } as unknown as Meeting), "");
console.log("✓ the matrix never says covered when something was not checked\nAll traceability tests passed.");
