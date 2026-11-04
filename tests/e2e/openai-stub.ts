// A stand-in for OpenAI, Paystack and M-Pesa, used only by the Playwright tests so they run with no key and no spending. It proves our side of the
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

const paystack = new Map<string, { amount: number; currency: string }>();

createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    const json = (value: unknown) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); };
    if (req.url === "/health") return json({ ok: true });
    const text = Buffer.concat(chunks).toString();
    if (req.url === "/paystack/transaction/initialize") {
      const body = JSON.parse(text);
      paystack.set(body.reference, { amount: Number(body.amount), currency: body.currency });
      return json({ status: true, data: { authorization_url: "https://checkout.example.test/stub", reference: body.reference } });
    }
    if (req.url?.startsWith("/paystack/transaction/verify/")) {
      const charge = paystack.get(decodeURIComponent(req.url.split("/").pop()!));
      return json({ status: true, data: { status: "success", amount: charge?.amount, currency: charge?.currency, paid_at: new Date().toISOString() } });
    }
    if (req.url?.startsWith("/mpesa/oauth/")) return json({ access_token: "stub-token" });
    if (req.url === "/mpesa/mpesa/stkpush/v1/processrequest") return json({ ResponseCode: "0", CheckoutRequestID: `ws_CO_${crypto.randomUUID()}` });
    if (req.url === "/mpesa/mpesa/stkpushquery/v1/query") return json({ ResultCode: "0", ResultDesc: "Paid" });
    if (req.url === "/v1/responses") return json(respond(JSON.parse(Buffer.concat(chunks).toString())));
    if (req.url === "/v1/audio/transcriptions") return json({ text: "Please create a task called Voice task" });
    if (req.url === "/v1/audio/speech") { res.writeHead(200, { "Content-Type": "audio/mpeg" }); return res.end(Buffer.alloc(64)); }
    res.writeHead(404);
    res.end();
  });
}).listen(PORT, "localhost");
