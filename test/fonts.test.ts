// The faces both engines take from wasm/fonts/ draw every script they are there for.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { Engine as DeckEngine } from "../src/deck/engine";
import { Engine as PdfEngine } from "../src/pdf/engine";
import { deckFontUrls } from "../src/deck/fonts";
import { pdfFontFaces } from "../src/pdf/fonts";

const wasm = new URL("../wasm/", import.meta.url);
const built = ["deck/deckcraft_wasm_bg.wasm", "pdf/pdfcraft_wasm_bg.wasm", "fonts/OmnitextHans-Regular.otf"].every((f) => fs.existsSync(new URL(f, wasm)));
const read = (url: string) => fs.readFileSync(new URL(url));
const added = new Set<string>(); // the engine keeps a face for good and refuses it twice

// Two words of the same length per script: without a face both come out as the same empty boxes.
const WORDS = {
  "Simplified Chinese": ["hans", "们现场艺", "乐队夜间"],
  "Traditional Chinese": ["hans", "藝現場樂", "週們嗎妳"],
  Arabic: ["arabic", "سوق", "ليل"],
  Hebrew: ["hebrew", "שוק", "לילה".slice(0, 3)],
  Thai: ["thai", "ตลาด", "กลาง"],
} as const;

describe.skipIf(!built)("the faces loaded at run time", () => {
  it.each(Object.entries(WORDS))("draws %s on a slide", async (_name, [key, a, b]) => {
    const glue = await import(/* @vite-ignore */ new URL("deck/deckcraft_wasm.js", wasm).href);
    glue.initSync({ module: fs.readFileSync(new URL("deck/deckcraft_wasm_bg.wasm", wasm)) });
    const draw = (text: string) => {
      const e = new DeckEngine({ create: () => new glue.Deck() });
      if (!added.has(key)) e.handle({ op: "addFont", bytes: read(deckFontUrls[key]) });
      added.add(key);
      e.handle({ op: "execute", command: "file.new", params: {} });
      e.handle({ op: "execute", command: "insert.textBox", params: { rect: [60, 200, 400, 60], text } });
      return Buffer.from((e.handle({ op: "render", index: 0, scale: 0.5 }).value as { rgba: Uint8Array }).rgba);
    };
    const chars = [...new Set(a + b)];
    expect(draw(a).equals(draw(b))).toBe(false);
    // Each character against one no face has: the same picture means an empty box.
    const box = draw("\u{1FFFD}");
    for (const c of chars) expect(draw(c).equals(box), c).toBe(false);
  });

  it.each(Object.entries(WORDS))("writes %s into a PDF", async (_name, [, a, b]) => {
    const glue = await import(/* @vite-ignore */ new URL("pdf/pdfcraft_wasm.js", wasm).href);
    glue.initSync({ module: fs.readFileSync(new URL("pdf/pdfcraft_wasm_bg.wasm", wasm)) });
    for (const f of pdfFontFaces) glue.add_font(read(f.url), f.family, f.style, f.scripts);
    const e = new PdfEngine({ open: (bytes: Uint8Array, password?: string) => new glue.Pdf(bytes, password), stamps: () => "[]", createDigitalId: () => new Uint8Array() });
    const pdf = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]>>endobj\ntrailer<</Root 1 0 R>>";
    e.handle({ op: "open", bytes: new TextEncoder().encode(pdf) });
    expect(() => e.handle({ op: "addText", page: 0, view: [20, 20, 280, 100], text: a + b })).not.toThrow();
  });
});
