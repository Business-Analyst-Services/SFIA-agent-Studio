// A stand-in for the Recall.ai API, for tests. It records what it was asked, and its bot's progress is set by the test.
import http from "node:http";

export function fakeRecall() {
  const calls: { method: string; path: string; auth: string; body: any }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  const bot = { status: [] as { code: string; sub_code?: string }[], refuse: 0, made: 0 };
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", c => (raw += c));
    req.on("end", () => {
      const path = (req.url ?? "").replace("/api/v1/bot/", "");
      if (req.method !== "GET") calls.push({ method: req.method!, path, auth: req.headers.authorization ?? "", body: raw ? JSON.parse(raw) : null });
      const answer = (code: number, o: object) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
      if (bot.refuse) return answer(bot.refuse, { detail: "no" });
      if (req.method === "POST" && path === "") { bot.status = [{ code: "joining_call" }]; return answer(201, { id: `bot-${++bot.made}` }); }
      if (req.method === "GET") return answer(200, { id: "bot", status_changes: bot.status });
      answer(200, {});
    });
  });
  return { calls, bot, listen: () => new Promise<string>(ok => server.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${(server.address() as { port: number }).port}`))) };
}
