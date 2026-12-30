// Append-only audit trail of every delegation, tool call and approval.
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR } from "./catalog.js";

const dir = join(DATA_DIR, "logs");
mkdirSync(dir, { recursive: true });

export function audit(event: string, data: Record<string, unknown>) {
  const line = JSON.stringify({ at: new Date().toISOString(), event, ...data });
  appendFileSync(join(dir, "audit.jsonl"), line + "\n");
}
