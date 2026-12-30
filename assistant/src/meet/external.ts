// Muster as a guest in someone else's call (Microsoft Teams or Google Meet), through a Recall.ai bot.
// The bot shows our stage page as its camera, so the page's sound and picture are what the call hears and sees.
// What people say comes back as webhooks. API: https://docs.recall.ai
import { randomBytes, timingSafeEqual } from "node:crypto";
import { audit } from "../audit.js";
import { save, type ExternalCall, type Meeting } from "./store.js";

const REGIONS = ["us-west-2", "us-east-1", "eu-central-1", "ap-northeast-1"];
const NAMES: Record<string, ExternalCall["platform"]> = { "teams.microsoft.com": "Microsoft Teams", "teams.live.com": "Microsoft Teams", "teams.cloud.microsoft": "Microsoft Teams", "meet.google.com": "Google Meet" };
const HELLO = "Hi, I'm Muster, an AI teammate. I listen to this call and write down what's said, so I can help. Say \"Muster, join us\" to bring me into the conversation.";
const POLL_MS = Number(process.env.RECALL_POLL_MS ?? 4000);
const RETRY_MS = Number(process.env.RECALL_RETRY_MS ?? 30_000);

/** Finds a Teams or Meet link in what was pasted, which may be a whole invitation or an Outlook "safe link". */
export function parseCallLink(pasted: string): { url: string; platform: ExternalCall["platform"] } | null {
  for (const [found] of pasted.matchAll(/https:\/\/[^\s<>"]+/g)) {
    try {
      let u = new URL(found.replace(/[).,;]+$/, ""));
      if (u.hostname.endsWith(".safelinks.protection.outlook.com")) u = new URL(u.searchParams.get("url") ?? "");
      const platform = NAMES[u.hostname];
      if (platform && u.protocol === "https:" && u.pathname.length > 1) return { url: u.href, platform };
    } catch { /* not a link we can use */ }
  }
  return null;
}

/** Why Muster can't be sent to outside calls yet, or null when it can. */
export function setupProblem(): string | null {
  const { RECALL_API_KEY: key, RECALL_REGION: region } = process.env;
  if (!key || !region) return "To send Muster to Teams or Google Meet, add RECALL_API_KEY and RECALL_REGION to the server's settings.";
  if (!REGIONS.includes(region.trim())) return `RECALL_REGION must be one of ${REGIONS.join(", ")}. It's the start of the address you log in to Recall.ai at.`;
  return null;
}

/** The address Recall.ai can reach this server on. */
export function publicUrl(host: string): string {
  const set = process.env.MUSTER_PUBLIC_URL ?? "";
  return (set.startsWith("https://") ? set : process.env.RENDER_EXTERNAL_URL || `https://${host}`).replace(/\/+$/, "");
}

class RecallError extends Error { constructor(public status: number, message: string) { super(message); } }

async function recall(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
  const base = process.env.RECALL_BASE_URL ?? `https://${process.env.RECALL_REGION?.trim()}.recall.ai`;
  const r = await fetch(`${base}/api/v1/bot/${path}`, {
    method, headers: { authorization: `Token ${process.env.RECALL_API_KEY?.trim()}`, "content-type": "application/json", accept: "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  });
  const text = await r.text();
  if (!r.ok) throw new RecallError(r.status, `Recall.ai answered ${r.status}: ${text.slice(0, 300)}`);
  try { return JSON.parse(text) as Record<string, unknown>; } catch { return {}; }
}

function explain(e: unknown): string {
  const status = e instanceof RecallError ? e.status : 0;
  if (status === 401 || status === 403) return "Recall.ai didn't accept the key. Check that RECALL_API_KEY and RECALL_REGION come from the same Recall.ai account.";
  if (status === 402) return "Recall.ai says the account needs credit or a payment method.";
  if (status === 400) return "Recall.ai couldn't use that meeting link. Copy it again from the invitation.";
  if (status === 429 || status === 503 || status === 507) return "Recall.ai is busy. Try again in a minute.";
  return "Muster couldn't reach Recall.ai. Try again in a minute.";
}

const REASONS: Record<string, string> = {
  timeout_exceeded_waiting_room: "Nobody let Muster in from the lobby.",
  bot_kicked_from_waiting_room: "Someone turned Muster away in the lobby.",
  bot_kicked_from_call: "Someone removed Muster from the call.",
  meeting_not_started: "The meeting hasn't started yet. Start it, then send Muster again.",
  microsoft_teams_event_not_started_for_external: "The meeting hasn't started yet. Start it, then send Muster again.",
  meeting_not_accessible: "The meeting's settings don't let Muster join. The organiser or their IT team needs to allow outside guests.",
  meeting_not_found: "That meeting couldn't be found. Copy the link again.",
  microsoft_teams_sign_in_credentials_missing: "This meeting only lets in people who are signed in, so Muster can't join as a guest.",
  microsoft_teams_captcha_error: "This organisation makes guests pass a robot check, so Muster can't join. Their IT team can turn that off.",
  microsoft_teams_bot_not_invited: "Only invited people can join this meeting, so Muster can't.",
};
/** The call itself finished, so the meeting's record can be written. Otherwise Muster may be sent back in. */
const callIsOver = (sub: string) => /everyone_left|noone_joined|only_bots|silence|ended_by_host|by_platform_(idle|max_length)/.test(sub);

export interface Host {
  m: Meeting;
  sync(): void;
  note(text: string): void;
  finish(by: string): Promise<void>;
}

export const makeCall = (url: string, platform: ExternalCall["platform"], base: string): ExternalCall => ({
  url, platform, base, key: randomBytes(24).toString("base64url"), status: "joining", people: [], sharing: false,
});
export const isActive = (x?: ExternalCall) => Boolean(x && (x.status === "joining" || x.status === "lobby" || x.status === "in"));
export function keyOk(x: ExternalCall | undefined, given: unknown): boolean {
  if (!x || typeof given !== "string") return false;
  const a = Buffer.from(given), b = Buffer.from(x.key);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** One Recall.ai bot: sends it, follows how it is going, and takes it out again. */
export class Bridge {
  private timer: NodeJS.Timeout | null = null;
  constructor(private host: Host) { if (this.x.botId && isActive(this.x)) this.poll(); } // after a restart, pick the call up again
  private get x() { return this.host.m.external!; }

  private set(status: ExternalCall["status"], reason?: string) {
    if (this.x.status === status && this.x.reason === reason) return;
    Object.assign(this.x, { status, reason });
    if (!isActive(this.x)) { this.x.sharing = false; for (const p of this.x.people) p.here = false; }
    audit("meet.external", { meeting: this.host.m.id, platform: this.x.platform, status, reason });
    save(this.host.m); this.host.sync();
  }
  private page(view: "camera" | "screen") { return { kind: "webpage", config: { url: `${this.x.base}/meet/${this.host.m.id}/stage?view=${view}&key=${this.x.key}` } }; }

  async send() {
    const m = this.host.m, x = this.x;
    x.botId = undefined;
    for (const p of x.people) p.id = `before:${p.id}`; // the next call numbers people afresh, so nobody inherits another person's permission
    this.set("joining");
    const body = {
      meeting_url: x.url, bot_name: "Muster", metadata: { meeting: m.id },
      variant: { microsoft_teams: "web_4_core", google_meet: "web_4_core" }, // the default size drops frames when it shows a web page
      output_media: { camera: this.page("camera") },
      recording_config: {
        retention: null, // Recall.ai keeps no recording; the words are kept here, with the meeting
        transcript: { provider: { recallai_streaming: { mode: "prioritize_low_latency", language_code: "en" } }, diarization: { use_separate_streams_when_available: true } },
        realtime_endpoints: [{
          type: "webhook", url: `${x.base}/api/meet/${m.id}/recall/?token=${x.key}`,
          events: ["transcript.data", "participant_events.join", "participant_events.leave", "participant_events.chat_message"],
        }],
      },
      automatic_leave: { waiting_room_timeout: 1200, everyone_left_timeout: { timeout: 60 } },
    };
    for (let tries = 1; ; tries++) {
      try {
        const id = String((await recall("POST", "", body)).id ?? "");
        if (!id) throw new Error("Recall.ai gave no bot id");
        x.botId = id; save(m);
        if (m.endedAt) return void this.leave();
        return this.poll();
      } catch (e) {
        console.error("Could not send Muster to the call:", e instanceof Error ? e.message : e);
        if (m.endedAt) return;
        if (!(e instanceof RecallError && [429, 503, 507].includes(e.status)) || tries >= 4) return this.set("failed", explain(e));
        await new Promise(ok => setTimeout(ok, RETRY_MS));
        if (m.endedAt) return;
      }
    }
  }

  private poll() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      const id = this.x.botId!;
      try {
        const log = (await recall("GET", `${id}/`)).status_changes as { code: string; sub_code?: string | null }[] | undefined;
        if (this.x.botId !== id || this.host.m.endedAt) return;
        await this.follow(log ?? []);
      } catch (e) { console.error("Could not check on Muster's call:", e instanceof Error ? e.message : e); }
      if (isActive(this.x) && !this.host.m.endedAt) this.poll();
    }, this.x.status === "in" ? POLL_MS * 3 : POLL_MS);
    this.timer.unref();
  }

  private async follow(log: { code: string; sub_code?: string | null }[]) {
    const last = log.findLast(s => /^(joining_call|in_waiting_room|in_call|call_ended|done|fatal)/.test(s.code));
    if (!last) return;
    if (last.code === "joining_call") return this.set("joining");
    if (last.code === "in_waiting_room") return this.set("lobby");
    if (last.code.startsWith("in_call")) {
      if (this.x.status === "in") return;
      this.set("in");
      this.host.note(`Muster joined the ${this.x.platform} call`);
      await recall("POST", `${this.x.botId}/send_chat_message/`, { to: "everyone", message: HELLO }).catch(e => console.error("Could not post in the call's chat:", e instanceof Error ? e.message : e));
      return;
    }
    const was = log.some(s => s.code.startsWith("in_call")), sub = log.findLast(s => s.sub_code)?.sub_code ?? "";
    this.set(was ? "left" : "failed", REASONS[sub] ?? (was ? "Muster is no longer in the call." : `Muster couldn't join the call${sub ? ` (${sub.replace(/_/g, " ")})` : ""}.`));
    if (!was) return;
    this.host.note(`Muster left the ${this.x.platform} call`);
    if (callIsOver(sub)) await this.host.finish("");
  }

  async share(on: boolean) {
    if (this.x.status !== "in" || !this.x.botId) throw new Error("Muster isn't in the call yet.");
    if (on === this.x.sharing) return;
    try {
      if (on) await recall("POST", `${this.x.botId}/output_media/`, { screenshare: this.page("screen") });
      else await recall("DELETE", `${this.x.botId}/output_media/`, { screenshare: true });
    } catch (e) {
      console.error("Screen sharing failed:", e instanceof Error ? e.message : e);
      throw new Error(on ? "Muster couldn't share its screen. In the call, check that guests are allowed to present." : "Muster couldn't stop sharing. Try again.");
    }
    this.x.sharing = on; save(this.host.m); this.host.sync();
  }

  async leave() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const id = this.x.botId;
    if (id && isActive(this.x)) {
      try { await recall("POST", `${id}/leave_call/`); }
      catch (e) { console.error("Could not take Muster out of the call:", e instanceof Error ? e.message : e); this.set("left", `Muster may still be in the call. Remove it from the ${this.x.platform} people list.`); return; }
    }
    this.set("left");
  }
}

/** One thing that happened in the call, from Recall.ai's webhook. */
export interface CallEvent { kind: "said" | "typed" | "came" | "went"; personId: string; name: string; text: string; key: string }
export function readEvent(body: unknown): CallEvent | null {
  const b = body as { event?: string; data?: { data?: { words?: { text?: string; start_timestamp?: { relative?: number } }[]; participant?: { id?: number | string; name?: string | null }; data?: { text?: string }; timestamp?: { absolute?: string } } } };
  const d = b?.data?.data, p = d?.participant;
  if (!d || p?.id == null) return null;
  const kind = ({ "transcript.data": "said", "participant_events.chat_message": "typed", "participant_events.join": "came", "participant_events.leave": "went" } as const)[b.event ?? ""];
  if (!kind) return null;
  const words = Array.isArray(d.words) ? d.words : [];
  const text = kind === "said" ? words.map(w => w.text ?? "").join(" ") : kind === "typed" ? String(d.data?.text ?? "") : "";
  return { kind, personId: String(p.id).slice(0, 60), name: String(p.name ?? "").replace(/[\n\r:()<>]/g, " ").trim().slice(0, 40) || "Someone", text: text.replace(/\s+/g, " ").trim().slice(0, 4000), key: `${kind}:${p.id}:${words[0]?.start_timestamp?.relative ?? d.timestamp?.absolute ?? ""}` };
}
