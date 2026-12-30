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

const clips = new Map<string, Buffer>();
export const getClip = (id: string) => clips.get(id);

/** Turn a sentence into speech. Returns the clip id, or undefined so browsers use their own voice instead. */
export async function synthesise(text: string): Promise<string | undefined> {
  const key = process.env.ELEVENLABS_API_KEY, voice = process.env.ELEVENLABS_VOICE_ID;
  if (!key || !voice) return undefined;
  const base = process.env.ELEVENLABS_BASE_URL ?? "https://api.elevenlabs.io";
  try {
    const r = await fetch(`${base}/v1/text-to-speech/${encodeURIComponent(voice)}`, {
      method: "POST", headers: { "xi-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({ text, model_id: process.env.ELEVENLABS_MODEL ?? "eleven_multilingual_v2" }), signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const id = randomUUID();
    clips.set(id, Buffer.from(await r.arrayBuffer()));
    setTimeout(() => clips.delete(id), 5 * 60_000).unref();
    return id;
  } catch (e) {
    console.error("ElevenLabs failed, using the browser voice:", e instanceof Error ? e.message : e);
    return undefined;
  }
}
