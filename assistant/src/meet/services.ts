// Outside services the meeting room can use: TURN relays for the call, and a premium voice for Muster. Both are optional.
import { randomUUID } from "node:crypto";

export interface IceServer { urls: string | string[]; username?: string; credential?: string }
const STUN: IceServer[] = [{ urls: "stun:stun.cloudflare.com:3478" }];

/** Connection servers for one person's browser. Without a TURN relay, people behind strict firewalls can't see or hear each other. */
export async function iceServers(): Promise<IceServer[]> {
  const { CLOUDFLARE_TURN_KEY_ID: id, CLOUDFLARE_TURN_API_TOKEN: token, TURN_URLS, TURN_USERNAME, TURN_CREDENTIAL } = process.env;
  if (id && token) {
    try {
      const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(id)}/credentials/generate-ice-servers`, {
        method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ ttl: 86400 }), signal: AbortSignal.timeout(5000),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return (await r.json() as { iceServers: IceServer[] }).iceServers;
    } catch (e) { console.error("Cloudflare TURN failed, calls will only connect directly:", e instanceof Error ? e.message : e); }
  }
  if (TURN_URLS) return [...STUN, { urls: TURN_URLS.split(",").map(s => s.trim()), username: TURN_USERNAME, credential: TURN_CREDENTIAL }];
  return STUN;
}

/** A premium voice: MiniMax, or ElevenLabs if there is no MiniMax key. */
const provider = () => process.env.MINIMAX_API_KEY ? "MiniMax" : process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_VOICE_ID ? "ElevenLabs" : null;
export const hasVoice = () => provider() !== null;
const list = (v?: string) => (v ?? "").split(",").map(s => s.trim()).filter(Boolean);
/** Muster has its own voice. Agents share the others, and each agent always gets the same one. */
function voiceFor(who: string, main: string, others: string[]) {
  if (who === "Muster" || !others.length) return main;
  return others[[...who].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0) % others.length];
}

async function minimax(text: string, who: string): Promise<Buffer> {
  const e = process.env;
  const voice = voiceFor(who, e.MINIMAX_VOICE_ID?.trim() || "English_Aussie_Bloke", list(e.MINIMAX_AGENT_VOICE_IDS ?? "English_Trustworth_Man,English_CalmWoman,English_Diligent_Man,English_ConfidentWoman,English_Graceful_Lady"));
  const r = await fetch(`${e.MINIMAX_BASE_URL ?? "https://api.minimax.io"}/v1/t2a_v2`, {
    method: "POST", headers: { authorization: `Bearer ${e.MINIMAX_API_KEY!.trim()}`, "content-type": "application/json" },
    body: JSON.stringify({ model: e.MINIMAX_MODEL ?? "speech-2.8-turbo", text, stream: false, output_format: "hex", language_boost: "English", voice_setting: { voice_id: voice, speed: 1, vol: 1, pitch: 0 }, audio_setting: { format: "mp3", sample_rate: 32000, bitrate: 128000, channel: 1 } }),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  // MiniMax answers 200 even when it fails; the real result is in base_resp.
  const j = await r.json() as { data?: { audio?: string } | null; base_resp?: { status_code: number; status_msg: string } };
  if (j.base_resp?.status_code || !j.data?.audio) throw new Error(`${j.base_resp?.status_code ?? "no audio"} ${j.base_resp?.status_msg ?? ""}`);
  return Buffer.from(j.data.audio, "hex");
}

async function elevenlabs(text: string, who: string): Promise<Buffer> {
  const e = process.env, voice = voiceFor(who, e.ELEVENLABS_VOICE_ID!, list(e.ELEVENLABS_AGENT_VOICE_IDS));
  const r = await fetch(`${e.ELEVENLABS_BASE_URL ?? "https://api.elevenlabs.io"}/v1/text-to-speech/${encodeURIComponent(voice)}`, {
    method: "POST", headers: { "xi-api-key": e.ELEVENLABS_API_KEY!, "content-type": "application/json" },
    body: JSON.stringify({ text, model_id: e.ELEVENLABS_MODEL ?? "eleven_multilingual_v2" }), signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

const clips = new Map<string, Buffer>();
export const getClip = (id: string) => clips.get(id);

/** Turn a sentence into speech. Returns the clip id, or undefined so browsers use their own voice instead. */
export async function synthesise(text: string, who = "Muster"): Promise<string | undefined> {
  const p = provider();
  if (!p) return undefined;
  try {
    const audio = await (p === "MiniMax" ? minimax : elevenlabs)(text, who), id = randomUUID();
    clips.set(id, audio);
    setTimeout(() => clips.delete(id), 5 * 60_000).unref();
    return id;
  } catch (e) {
    console.error(`${p} failed, using the browser voice:`, e instanceof Error ? e.message : e);
    return undefined;
  }
}
