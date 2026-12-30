// Works out what Muster heard: was it called, is it hearing itself, did two microphones pick up one person?

const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, " ").split(/\s+/).filter(Boolean);

/** Did someone call Muster by name? Speech recognition often hears "mustard" or "master", so those count at the start of a sentence. */
export function callsMuster(text: string): boolean {
  if (/\bmuster\b/i.test(text)) return true;
  return /^\W*(?:(?:hey|hi|ok|okay|g'?day|so|alright|right)\W+)?(?:mustard|master|mustor|musta|mustar)\b[\s,.!?]/i.test(`${text} `);
}

/** "Stop" or "Muster, stop" while Muster is talking. */
export const asksToStop = (text: string) => /^\W*(?:(?:hey|ok|okay)\W+)?(?:must\w+\W+)?(?:stop|quiet|hang on|hold on|wait)(?:\W+(?:stop|please|muster|talking|a sec\w*))*\W*$/i.test(text);

/** Share of the heard word pairs that also appear in what was said. */
function overlap(heard: string, said: string) {
  const h = words(heard), s = words(said);
  if (h.length < 3) return 0;
  const pairs = (w: string[]) => w.slice(1).map((x, i) => `${w[i]} ${x}`);
  const known = new Set(pairs(s)), mine = pairs(h);
  return mine.filter(p => known.has(p)).length / mine.length;
}

/** A microphone picked up Muster's (or an agent's) own voice from the speakers. */
export const isEcho = (heard: string, recentlySpoken: string[]) => overlap(heard, recentlySpoken.join(" ")) >= 0.6;

/** The same words from another person's microphone a moment ago. */
export const isSameSpeech = (heard: string, other: string) => overlap(heard, other) >= 0.7;

/** Take finished sentences off the front of a growing reply, so Muster can start speaking before the reply is complete. */
export function takeSentences(buffer: string): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  let rest = buffer, m: RegExpMatchArray | null;
  while ((m = rest.match(/^([\s\S]{12,}?[.!?]["')\]]?)\s+(?=\S)/))) { sentences.push(m[1].trim()); rest = rest.slice(m[0].length); }
  return { sentences, rest };
}
