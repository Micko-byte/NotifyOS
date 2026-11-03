import { afterEach, describe, expect, it, vi } from "vitest";
import { chunkPages, extractText, MAX_DOCUMENT_BYTES, validateUpload } from "../../packages/services/src/document-parsing";
import { cosineSimilarity, EMBEDDING_MODEL, openAiEmbedder } from "../../packages/services/src/embeddings";
import { AppError } from "../../packages/services/src/errors";
import { makeDocx, makePdf, makeText } from "../support/files";

describe("upload validation", () => {
  it("accepts files whose contents match their type", async () => {
    expect(validateUpload("policy.pdf", makePdf(["Hello"])).parser).toBe("pdf");
    expect(validateUpload("notes.txt", makeText("Hello")).parser).toBe("text");
    expect(validateUpload("contract.docx", await makeDocx(["Hello"])).parser).toBe("docx");
    expect(validateUpload("logo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1])).parser).toBeNull();
  });

  it("refuses a disguised or disallowed file", () => {
    const executable = new Uint8Array([0x4d, 0x5a, 0x90, 0x00]);
    expect(() => validateUpload("invoice.pdf", executable)).toThrow(/not a valid .pdf/);
    expect(() => validateUpload("photo.png", makeText("not an image"))).toThrow(/not a valid .png/);
    expect(() => validateUpload("notes.txt", executable)).toThrow(/not a valid .txt/);
    expect(() => validateUpload("tool.exe", executable)).toThrow(/not allowed/);
    expect(() => validateUpload("page.html", makeText("<script></script>"))).toThrow(/not allowed/);
    expect(() => validateUpload("noextension", makeText("x"))).toThrow(/not allowed/);
  });

  it("refuses empty and oversized files", () => {
    expect(() => validateUpload("a.txt", new Uint8Array())).toThrow(/empty/);
    expect(() => validateUpload("a.txt", new Uint8Array(MAX_DOCUMENT_BYTES + 1))).toThrow(/10 MB/);
  });

  it("cleans the file name so it cannot escape a path or break a header", () => {
    expect(validateUpload('../../etc/"pass\nwd".txt', makeText("x")).filename).toBe('.._.._etc_passwd.txt');
  });
});

describe("text extraction", () => {
  it("reads a real PDF with page numbers", async () => {
    const pages = await extractText(makePdf(["First page text", "Second page text"]), "pdf");
    expect(pages.map((p) => p.page)).toEqual([1, 2]);
    expect(pages[1].text).toContain("Second page text");
  });

  it("reads a real Word file", async () => {
    const pages = await extractText(await makeDocx(["Paragraph one", "Paragraph two"]), "docx");
    expect(pages[0].text).toContain("Paragraph two");
  });

  it("raises on a corrupt file", async () => {
    await expect(extractText(new Uint8Array(Buffer.from("%PDF-1.4 this is not really a pdf")), "pdf")).rejects.toThrow();
    await expect(extractText(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2]), "docx")).rejects.toThrow();
  });
});

describe("chunking", () => {
  it("keeps short text whole, and drops empty pages", () => {
    expect(chunkPages([{ page: 1, text: "Short." }, { page: 2, text: "   " }])).toEqual([{ page: 1, text: "Short." }]);
  });

  it("splits long text with overlap, loses nothing, and always finishes", () => {
    const sentences = Array.from({ length: 200 }, (_, i) => `Sentence number ${i} is here.`);
    const chunks = chunkPages([{ page: 3, text: sentences.join(" ") }]);
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks.every((c) => c.page === 3 && c.text.length <= 1200)).toBe(true);
    const joined = chunks.map((c) => c.text).join(" ");
    for (const sentence of sentences) expect(joined).toContain(sentence);
    // No spaces or punctuation to break on.
    expect(chunkPages([{ page: null, text: "x".repeat(5000) }]).length).toBeGreaterThan(3);
  });
});

describe("OpenAI embeddings", () => {
  const original = process.env.OPENAI_API_KEY;
  afterEach(() => { process.env.OPENAI_API_KEY = original; });

  it("raises instead of simulating when there is no key, without calling out", async () => {
    process.env.OPENAI_API_KEY = "";
    const fetcher = vi.fn();
    const error = await openAiEmbedder(fetcher as unknown as typeof fetch)(["hello"]).catch((e) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe("not_configured");
    expect(error.message).toContain("OPENAI_API_KEY");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("sends the expected request and restores the order of the results", async () => {
    process.env.OPENAI_API_KEY = "test-key-value";
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ data: [{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }] })));
    expect(await openAiEmbedder(fetcher as unknown as typeof fetch)(["a", "b"])).toEqual([[1], [2]]);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/embeddings");
    expect(JSON.parse(init.body as string)).toEqual({ model: EMBEDDING_MODEL, input: ["a", "b"] });
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-key-value");
  });

  it("reports failures without echoing the provider's response", async () => {
    process.env.OPENAI_API_KEY = "test-key-value";
    const fetcher = vi.fn(async () => new Response("secret detail", { status: 401 }));
    const error = await openAiEmbedder(fetcher as unknown as typeof fetch)(["a"]).catch((e) => e);
    expect(error.message).toContain("401");
    expect(error.message).not.toContain("secret detail");
    const short = vi.fn(async () => new Response(JSON.stringify({ data: [] })));
    await expect(openAiEmbedder(short as unknown as typeof fetch)(["a"])).rejects.toThrow(/wrong number/);
  });

  it("measures similarity", () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosineSimilarity([1, 0], [1])).toBe(0);
    expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
  });
});
