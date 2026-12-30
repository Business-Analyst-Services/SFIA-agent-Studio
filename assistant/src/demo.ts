// Runs the app with the scripted stand-in for Claude, so the meeting room can be tried without an API key.
import { fakeClaude } from "./fake-claude.js";
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${await fakeClaude(Number(process.env.DEMO_AGENT_MS ?? 4000)).listen()}`;
process.env.ANTHROPIC_API_KEY = "demo";
console.log("Demo: Muster is following a script, not thinking. Set ANTHROPIC_API_KEY and use npm run dev for the real thing.");
await import("./index.js");
