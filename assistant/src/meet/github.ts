// The project's GitHub repository, where agents' code is kept. Only this server holds the key: the agents work on a
// copy, hand back a bundle, and this file puts it on a branch. Nothing here writes to the main branch except goLive().
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const API = () => process.env.MUSTER_GITHUB_API ?? "https://api.github.com";
const HOST = () => process.env.MUSTER_GITHUB_HOST ?? "https://github.com";
const token = () => process.env.MUSTER_GITHUB_TOKEN?.trim() ?? "";
/** "owner/name", also when someone pastes the repository's web address. */
export const repoName = () => (process.env.MUSTER_BUILD_REPO ?? "").trim().replace(/^https:\/\/github\.com\//, "").replace(/(\.git)?\/?$/, "");
export const canBuild = () => Boolean(token()) && /^[\w-]+\/[\w.-]+$/.test(repoName());

async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${API()}${path}`, {
    method: init.method ?? "GET", signal: AbortSignal.timeout(30_000),
    headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token()}`, "user-agent": "muster", ...(init.body ? { "content-type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  if (res.ok) return await res.json() as T;
  const said = ((await res.json().catch(() => ({}))) as { message?: string }).message ?? "";
  if (res.status === 401) throw new Error("GitHub didn't accept MUSTER_GITHUB_TOKEN. It may have expired.");
  if (path.endsWith("/merge") && [405, 409].includes(res.status)) throw new Error(`GitHub can't merge this version. Something else may have changed the project since. GitHub said: ${said}`);
  if (res.status === 403 || res.status === 404) throw new Error(`The GitHub key can't do this on ${repoName()}. Check the repository name and the key's permissions. GitHub said: ${said}`);
  throw new Error(`GitHub answered ${res.status}: ${said}`);
}
const repo = <T>(path: string, init?: { method?: string; body?: unknown }) => api<T>(`/repos/${repoName()}${path}`, init);

async function git(dir: string, args: string[], env: Record<string, string> = {}): Promise<string> {
  // The key goes in through the environment, so it never shows in a process list or an error message.
  const auth = Buffer.from(`x-access-token:${token()}`).toString("base64");
  try {
    const { stdout } = await exec("git", ["-c", "core.hooksPath=/dev/null", ...args], {
      cwd: dir, timeout: 180_000, maxBuffer: 64 * 1024 * 1024,
      env: { PATH: process.env.PATH, HOME: dir, HTTPS_PROXY: process.env.HTTPS_PROXY, SSL_CERT_FILE: process.env.SSL_CERT_FILE, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `http.${HOST()}/.extraHeader`, GIT_CONFIG_VALUE_0: `Authorization: Basic ${auth}`, ...env },
    });
    return stdout.trim();
  } catch (e) {
    const err = String((e as { stderr?: string }).stderr || (e instanceof Error ? e.message : e));
    throw new Error(`git ${args[0]} failed: ${err.trim().split("\n").slice(-3).join(" ").slice(0, 300)}`);
  }
}

/** The agent's work can't be used, so trying again means starting over. Other errors can be fixed and picked up. */
export class WorkEnded extends Error {}

export interface Copy { dir: string; mainBranch: string; base: string; bundle: string; done: () => Promise<void> }

/** A fresh copy of the branch (or of the main branch, when the branch doesn't exist yet), packed for an agent. */
export async function copyRepo(branch: string): Promise<Copy> {
  const { default_branch: mainBranch, private: isPrivate } = await repo<{ default_branch: string; private: boolean }>("");
  if (!isPrivate) throw new Error(`${repoName()} is public. Make it private in GitHub first, so the work isn't visible to everyone.`);
  const root = await mkdtemp(join(tmpdir(), "muster-build-")), dir = join(root, "repo"), bundle = join(root, "repo.bundle");
  const done = () => rm(root, { recursive: true, force: true });
  try {
    const url = `${HOST()}/${repoName()}.git`;
    const exists = await git(root, ["ls-remote", "--heads", url, `refs/heads/${branch}`]);
    await git(root, ["clone", "--quiet", "--no-checkout", "--single-branch", "--branch", exists ? branch : mainBranch, url, "repo"])
      .catch(e => { throw /not found in upstream/.test(String(e)) ? new Error(`${repoName()} is empty. Add a README to it in GitHub first.`) : e; });
    const base = await git(dir, ["rev-parse", "HEAD"]);
    await git(dir, ["branch", "-f", "work", base]);
    await git(dir, ["bundle", "create", "--quiet", bundle, "work"]);
    return { dir, mainBranch, base, bundle, done };
  } catch (e) { await done(); throw e; }
}

/** Puts an agent's work on the branch as one commit. Returns its id, or null when the agent changed nothing. */
export async function saveWork(copy: Copy, workBundle: string, branch: string, message: string): Promise<{ sha: string; files: string[] } | null> {
  const { dir, base, mainBranch } = copy;
  if (!branch.startsWith("muster/") || branch === mainBranch) throw new Error("Agents' work only goes on Muster's own branches.");
  await git(dir, ["-c", "fetch.fsckObjects=true", "fetch", "--quiet", "--no-tags", workBundle, "+refs/heads/work:refs/muster/work"])
    .catch(e => { throw new WorkEnded(`The agent's code could not be read: ${(e as Error).message}`); });
  await git(dir, ["merge-base", "--is-ancestor", base, "refs/muster/work"]).catch(() => { throw new WorkEnded("The agent's work doesn't start from the project's current code."); });
  const files = (await git(dir, ["diff", "--name-only", "--no-renames", "-z", base, "refs/muster/work"])).split("\0").filter(Boolean);
  if (!files.length) return null;
  // Workflow files run with the repository's own rights, so a person has to add them.
  if (files.some(f => f.toLowerCase().startsWith(".github/workflows/"))) throw new WorkEnded("The agent tried to change GitHub's automation files, which only a person may do.");
  // Vercel only previews a private project's commits when their author is someone on its team, so the key's owner is the author.
  const me = await api<{ id: number; login: string }>("/user");
  const who = { NAME: me.login, EMAIL: `${me.id}+${me.login}@users.noreply.github.com` };
  const sha = await git(dir, ["commit-tree", "refs/muster/work^{tree}", "-p", base, "-m", message], {
    GIT_AUTHOR_NAME: who.NAME, GIT_AUTHOR_EMAIL: who.EMAIL, GIT_COMMITTER_NAME: who.NAME, GIT_COMMITTER_EMAIL: who.EMAIL,
  });
  await git(dir, ["push", "--quiet", "origin", `${sha}:refs/heads/${branch}`]); // refused if someone else moved the branch
  return { sha, files };
}

export async function openPullRequest(branch: string, mainBranch: string, title: string, body: string): Promise<{ number: number; url: string }> {
  const owner = repoName().split("/")[0];
  const [open] = await repo<{ number: number; html_url: string }[]>(`/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`);
  const pr = open ?? await repo<{ number: number; html_url: string }>("/pulls", { method: "POST", body: { title, head: branch, base: mainBranch, body } });
  return { number: pr.number, url: pr.html_url };
}

export type SiteState = { state: "none" | "waiting" | "failed" } | { state: "ready"; url: string };
/** What the hosting service (Vercel) reports for a commit. It posts this to GitHub, so it needs no key of its own. */
export async function siteFor(sha: string): Promise<SiteState> {
  const [d] = await repo<{ id: number }[]>(`/deployments?sha=${sha}&per_page=1`);
  if (!d) return { state: "none" };
  const [s] = await repo<{ state: string; environment_url?: string }[]>(`/deployments/${d.id}/statuses?per_page=1`);
  if (s?.state === "success" && /^https:\/\//.test(s.environment_url ?? "")) return { state: "ready", url: s.environment_url! };
  return { state: s && ["error", "failure"].includes(s.state) ? "failed" : "waiting" };
}

/** Merges exactly the version a person approved. GitHub refuses if anything was added since. */
export async function goLive(pr: number, sha: string, title: string): Promise<string> {
  const r = await repo<{ sha: string }>(`/pulls/${pr}/merge`, { method: "PUT", body: { sha, merge_method: "squash", commit_title: title } });
  return r.sha;
}
