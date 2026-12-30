// Turns an agent's build into something people can open: code on a branch, a pull request, a preview, and going live
// once a team member says so.
import { join } from "node:path";
import { catalog } from "../muster.js";
import { audit } from "../audit.js";
import { build, type BuildJob } from "./builder.js";
import { WorkEnded, canBuild, copyRepo, goLive, openPullRequest, repoName, saveWork, siteFor } from "./github.js";
import { save, type Line, type Meeting, type Task } from "./store.js";

const POLL_MS = Number(process.env.MUSTER_SITE_POLL_MS ?? 10_000);
const NO_SITE_MS = 5 * 60_000, GIVE_UP_MS = 30 * 60_000;

export interface Hooks { m: Meeting; sync(): void; line(kind: Line["kind"], who: string, text: string): unknown; tell(reason: string): void }

// Agents build on each other's code, so one works on the repository at a time.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(run: () => Promise<T>): Promise<T> { const next = queue.then(run); queue = next.catch(() => {}); return next; }

export class Delivery {
  private going = false;
  constructor(private h: Hooks) {
    const s = h.m.site;
    if (s && canBuild() && (s.preview === "waiting" || s.live?.state === "waiting")) void this.watch();
  }

  /** Has the agent build its task, and saves the result. Returns the agent's write-up. */
  build(t: Task, brief: string, team: () => BuildJob["team"]): Promise<string> {
    this.step(t, "waiting its turn to build");
    return inTurn(async () => {
      const m = this.h.m;
      if (this.going) throw new Error("A version is going live right now. Start this again in a minute.");
      this.step(t, "getting the project's code");
      const n = m.site ? m.site.n + (m.site.live ? 1 : 0) : 1; // what is live is finished, so new work gets a new branch
      const branch = `muster/${m.id}${n > 1 ? `-${n}` : ""}`;
      const copy = await copyRepo(branch);
      try {
        this.step(t, "building and testing");
        const into = join(copy.dir, "..", "work.bundle");
        const r = await build({
          agent: catalog.agents.get(t.agentId)!, name: t.name, title: `${m.title}: ${t.name}`, brief, bundle: copy.bundle, team: team(), into,
          sessionId: t.sessionId, started: id => { t.sessionId = id; save(m); },
        });
        this.step(t, "saving the code");
        const saved = await saveWork(copy, into, branch, `${t.deliverable}\n\nBuilt by the ${t.name} agent in the Muster meeting ${m.id}.`);
        let note = "";
        if (saved) {
          const pr = await openPullRequest(branch, copy.mainBranch, m.title, `Built by Muster's agents for: ${t.goal}\n\nMerging this puts it on the live site. Use **Go live** on Muster's meeting page, so the approval is recorded there.`);
          m.site = { n, branch, repo: repoName(), pr, title: m.title, sha: saved.sha, at: Date.now(), preview: "waiting" };
          audit("meet.code_saved", { meeting: m.id, task: t.id, agent: t.agentId, branch, sha: saved.sha, files: saved.files.length, pr: pr.number });
          void this.watch();
          note = `\n\n## Code\n\n${saved.files.length} files changed in [pull request ${pr.number}](${pr.url}).`;
        } else note = "\n\n## Code\n\nNo code was changed.";
        t.sessionId = undefined;
        return (r.passed ? "" : "> [!WARNING]\n> The final check found this work does not meet every requirement yet. Read what is not done before approving it.\n\n") + r.summary + note;
      } catch (e) {
        if (e instanceof WorkEnded) t.sessionId = undefined; // otherwise "Start again" picks up the finished work, at no extra cost
        throw e;
      } finally { t.step = undefined; await copy.done(); }
    }).finally(() => { t.step = undefined; });
  }

  private step(t: Task, step: string) { t.step = step; save(this.h.m); this.h.sync(); }

  /** Follows the hosting service until the newest version can be opened, or a version that went live is up. */
  private async watch() {
    const { m } = this.h, s = m.site!, live = s.live, sha = live?.sha ?? s.sha, since = live?.at ?? s.at;
    for (;;) {
      if (m.site !== s || (!live && s.live)) return; // a newer version, or going live, took over
      const site = await siteFor(sha).catch(() => ({ state: "waiting" as const }));
      if (m.site !== s || (!live && s.live)) return;
      const age = Date.now() - since;
      const state = site.state === "ready" || site.state === "failed" ? site.state : age > (site.state === "none" ? NO_SITE_MS : GIVE_UP_MS) ? "none" : "waiting";
      if (state !== "waiting") {
        const url = site.state === "ready" ? site.url : undefined;
        if (live) { live.state = state; live.url = url; } else { s.preview = state; s.previewUrl = url; }
        audit(live ? "meet.live_result" : "meet.preview_result", { meeting: m.id, sha, state, url });
        const what = live ? "The live site" : "The preview";
        const text = state === "ready" ? (live ? "The new version is live" : "The preview is ready to open") : state === "failed" ? `${what} could not be built` : `${what} has not appeared`;
        this.h.line("note", "", text);
        save(m); this.h.sync();
        this.h.tell(`${text}. Tell the room in one sentence${state === "ready" && !live ? ", and that a team member can press Go live once they are happy with it" : ""}.`);
        return;
      }
      await new Promise(ok => setTimeout(ok, POLL_MS));
    }
  }

  /** A team member approved this exact version. */
  async goLive(sha: string, by: string) {
    const { m } = this.h, s = m.site;
    if (!s || s.live || this.going) throw new Error("There is nothing waiting to go live.");
    if (s.sha !== sha) throw new Error("There is a newer version. Look at its preview first.");
    if (s.preview !== "ready") throw new Error("The preview has to work before this can go live.");
    if (m.tasks.some(t => t.build && t.status === "working")) throw new Error("An agent is still building. Wait for the new preview.");
    if (s.repo !== repoName()) throw new Error(`This was built in ${s.repo}, but Muster is now connected to ${repoName() || "no repository"}.`);
    this.going = true;
    try {
      audit("meet.go_live_approved", { meeting: m.id, by, sha, pr: s.pr.number });
      s.live = { sha: await goLive(s.pr.number, sha, `${s.title} (#${s.pr.number})`), by, at: Date.now(), state: "waiting" };
      this.h.line("note", "", `${by} approved going live`);
      save(m); this.h.sync();
      void this.watch();
    } catch (e) {
      audit("meet.go_live_failed", { meeting: m.id, by, sha, error: e instanceof Error ? e.message : String(e) });
      throw e;
    } finally { this.going = false; }
  }
}

/** For Muster: where the code stands. */
export function siteStatus(m: Meeting): string {
  const s = m.site;
  if (!s) return "";
  const live = { waiting: "going live now, not up yet", ready: "live", failed: "approved, but the live site failed to build", none: "approved, but nobody has seen it come up on the live site" };
  const preview = { waiting: "saved, and its preview is being made", ready: "ready to try on the preview link on screen, NOT live", failed: "saved, but its preview failed to build", none: "saved, but no preview appeared, so Vercel may not be connected to the repository" };
  return `\n\nThe software: ${s.live ? live[s.live.state] : preview[s.preview]}.`;
}
