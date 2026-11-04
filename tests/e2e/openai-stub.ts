// A stand-in for OpenAI, used only by the Playwright tests so they run with no key and no spending. It proves our side of the
// conversation, not OpenAI's: the real service has to be tried with a real key. The app has no knowledge of this file.
import { createServer } from "node:http";

const PORT = Number(process.env.OPENAI_STUB_PORT ?? 3199);

type Item = { role?: string; content?: string; type?: string; output?: string };

function respond(body: { input: Item[]; tools: { name: string }[] }) {
  const last = body.input[body.input.length - 1];
  const usage = { input_tokens: 100, output_tokens: 20 };
  const say = (text: string) => ({ output: [{ type: "message", content: [{ type: "output_text", text }] }], usage });
  if (last.type === "function_call_output") return say(`Tool answered: ${last.output}`);

  const text = last.content ?? "";
  const call = (name: string, args: unknown) => (body.tools.some((tool) => tool.name === name)
    ? { output: [{ type: "function_call", call_id: "call-1", name, arguments: JSON.stringify(args) }], usage }
    : say(`I have no ${name} tool for you`));
  const task = text.match(/task called (.+)$/i);
  if (task) return call("create_task", { title: task[1] });
  const invoice = text.match(/invoice organisation ([0-9a-f-]{36})/i);
  if (invoice) return call("create_draft_invoice", { organisationId: invoice[1], items: [{ description: "Agent work", quantity: "1", unitPrice: "2500.00", taxCode: "VAT16" }] });
  return say(`Stub reply to: ${text}`);
}

createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    const json = (value: unknown) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); };
    if (req.url === "/health") return json({ ok: true });
    if (req.url === "/v1/responses") return json(respond(JSON.parse(Buffer.concat(chunks).toString())));
    if (req.url === "/v1/audio/transcriptions") return json({ text: "Please create a task called Voice task" });
    if (req.url === "/v1/audio/speech") { res.writeHead(200, { "Content-Type": "audio/mpeg" }); return res.end(Buffer.alloc(64)); }
    res.writeHead(404);
    res.end();
  });
}).listen(PORT, "localhost");
