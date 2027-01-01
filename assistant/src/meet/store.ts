// Meetings on disk: one JSON file each, so a meeting's record and its agents' work survive a restart.
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomInt } from "node:crypto";
import { DATA_DIR } from "../catalog.js";

export interface Line {
  id: number;
  at: number;
  who: string;
  kind: "voice" | "chat" | "muster" | "agent" | "note"; // note = something the app did, such as "Dana joined"
  team: boolean; // said by someone who joined with the team code
  text: string;
}

export interface Assignment { agentId: string; name: string; family: string; task: string; deliverable: string; build?: boolean; buildsOn?: number[]; buildsOnTasks?: number[] } // build = makes working software, not a document. buildsOn = earlier entries of the same plan, counted from 1; buildsOnTasks = work that exists already
export interface Plan { id: number; goal: string; assignments: Assignment[]; status: "proposed" | "agreed" | "replaced" | "rejected"; at: number; agreedBy?: string }

export type TaskStatus = "working" | "review" | "approved" | "failed" | "interrupted";
export interface Task extends Assignment {
  id: number;
  planId: number;
  goal: string;
  from?: number[];    // the tasks this work is made from; it waits for them and is traced back to them
  status: TaskStatus;
  output: string;
  items?: TraceItem[]; // what this version of the output asks later work to deal with
  spoken: string;     // the one line the agent says when it takes the floor
  changedAt: number;  // when the status last changed
  round: number;      // 1, then one more each time the room sends it back
  feedback: string[]; // what the room asked for each time it sent the work back
  reviewedBy?: string;
  error?: string;
  step?: string;      // what a build is doing right now
  sessionId?: string; // the build's workspace, so a restart can pick it up
}

/** Someone in the outside call. `team` is set when a team member says this person may agree plans and approve work. */
export interface Caller { id: string; name: string; team: boolean; here: boolean }
/** Set when the meeting happens in Teams or Google Meet and Muster joins it there. */
export interface ExternalCall {
  url: string;
  platform: "Microsoft Teams" | "Google Meet";
  base: string;    // this server's public address
  key: string;     // lets Recall.ai's bot open the stage page and send us what it hears
  botId?: string;
  status: "joining" | "lobby" | "in" | "left" | "failed";
  reason?: string; // why it left or failed, in plain words
  people: Caller[];
  sharing: boolean;
  showing?: number; // the task whose output is on Muster's shared screen
}

/** The software this meeting's agents built. `sha` is the exact version people see on the preview. */
export interface Site {
  n: number; repo: string; branch: string; pr: { number: number; url: string }; title: string;
  sha: string; at: number;
  preview: "waiting" | "ready" | "failed" | "none"; previewUrl?: string;
  live?: { sha: string; by: string; at: number; state: "waiting" | "ready" | "failed" | "none"; url?: string };
}

/** Something in one deliverable that later work should deal with. */
export interface TraceItem { ref: string; item: string; priority: string }
/** What one later deliverable does about an item. extra = only in the later work; unsure = the check could not be confirmed against the text. */
export interface TraceRow extends TraceItem { match: string; status: "covered" | "partial" | "missing" | "conflict" | "n/a" | "extra" | "unsure"; note: string }
/** How one deliverable lines up with an earlier one. linked = IDs in the later work that an item was matched to. */
export interface Trace { from: number; to: number; state: "checking" | "done" | "failed"; rows: TraceRow[]; extras: TraceRow[]; linked: string[]; error?: string }

export interface Meeting {
  id: string;
  title: string;
  notes: string; // what the team has already written, for Muster and the agents to work from
  createdAt: number;
  endedAt?: number;
  listening: boolean;
  muster: "listening" | "in"; // hears everything but quiet, or part of the conversation
  lines: Line[];
  plans: Plan[];
  tasks: Task[];
  traces: Trace[];
  summary: string;
  external?: ExternalCall;
  site?: Site;
  nextId: number;
}

const dir = join(DATA_DIR, "meetings");
mkdirSync(dir, { recursive: true });

const LETTERS = "abcdefghjkmnpqrstuvwxyz";
const letters = (n: number) => Array.from({ length: n }, () => LETTERS[randomInt(LETTERS.length)]).join("");
export const newMeetingId = () => `${letters(3)}-${letters(4)}-${letters(3)}`;

const meetings = new Map<string, Meeting>();
for (const f of readdirSync(dir).filter(f => f.endsWith(".json"))) {
  try {
    const m = JSON.parse(readFileSync(join(dir, f), "utf8")) as Meeting;
    // Work that was running when the server stopped is not re-run by itself: it may have used tools already.
    for (const t of m.tasks) if (t.status === "working") { t.status = "interrupted"; t.step = undefined; t.changedAt = Date.now(); }
    m.traces ??= []; // meetings saved before there was a matrix
    for (const t of m.traces) if (t.state === "checking") { t.state = "failed"; t.error = "A restart stopped the check."; }
    meetings.set(m.id, m);
  } catch (e) { console.error(`Could not read meeting ${f}:`, e instanceof Error ? e.message : e); }
}

export const getMeeting = (id: string) => meetings.get(id);
export const listMeetings = () => [...meetings.values()].sort((a, b) => b.createdAt - a.createdAt);

export function createMeeting(title: string, notes: string, external?: ExternalCall): Meeting {
  const m: Meeting = {
    id: newMeetingId(), title, notes, createdAt: Date.now(), listening: true, muster: "listening",
    lines: [], plans: [], tasks: [], traces: [], summary: "", external, nextId: 1,
  };
  meetings.set(m.id, m);
  writeNow(m);
  return m;
}

const timers = new Map<string, NodeJS.Timeout>();
function writeNow(m: Meeting) {
  const file = join(dir, `${m.id}.json`);
  writeFileSync(`${file}.tmp`, JSON.stringify(m));
  renameSync(`${file}.tmp`, file);
}
/** Save soon. Changes that arrive together are written once. */
export function save(m: Meeting) {
  if (timers.has(m.id)) return;
  timers.set(m.id, setTimeout(() => { timers.delete(m.id); writeNow(m); }, 400));
}
export function flush() {
  for (const [id, t] of timers) { clearTimeout(t); writeNow(meetings.get(id)!); }
  timers.clear();
}
