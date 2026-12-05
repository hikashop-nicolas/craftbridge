// Runs the engine against the real DeckCraft wasm when `npm run build:deck-wasm` has produced wasm/deck/.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { Engine, type WasmModule } from "../src/deck/engine";
import type { Call } from "../src/deck/protocol";

const dir = new URL("../wasm/deck/", import.meta.url);
const built = fs.existsSync(new URL("deckcraft_wasm_bg.wasm", dir));

describe.skipIf(!built)("the real deck engine", () => {
  async function engine(): Promise<Engine> {
    const glue = await import(/* @vite-ignore */ new URL("deckcraft_wasm.js", dir).href);
    glue.initSync({ module: fs.readFileSync(new URL("deckcraft_wasm_bg.wasm", dir)) });
    const wasm: WasmModule = { create: () => new glue.Deck() };
    return new Engine(wasm);
  }
  const run = (e: Engine, call: Parameters<Engine["handle"]>[0]) => e.handle(call).value as any;

  it("creates, edits, renders and saves a presentation", async () => {
    const e = await engine();
    run(e, { op: "execute", command: "file.new", params: {} });
    expect((await run(e, { op: "overlay" })).slides).toBeGreaterThanOrEqual(1);
    run(e, { op: "execute", command: "insert.textBox", params: { rect: [60, 200, 400, 60], text: "Édité Ω 안녕" } });
    const info = run(e, { op: "execute", command: "slide.inspect", params: {} });
    expect(JSON.stringify(info.shapes)).toContain("Édité");
    const r = run(e, { op: "render", index: 0, scale: 0.5 });
    expect(r.width).toBeGreaterThan(100);
    expect(r.rgba.length).toBe(r.width * r.height * 4);
    const bytes = run(e, { op: "save" }) as Uint8Array;
    expect(bytes.length).toBeGreaterThan(1000);
    // the saved file reopens with the edit in it
    const again = await engine();
    run(again, { op: "load", name: "x.pptx", bytes });
    expect(JSON.stringify(run(again, { op: "execute", command: "slide.inspect", params: {} }).shapes)).toContain("Édité");
  });

  it("selects with the pointer, edits text in place and undoes", async () => {
    const e = await engine();
    run(e, { op: "execute", command: "file.new", params: {} });
    run(e, { op: "execute", command: "insert.textBox", params: { rect: [60, 200, 400, 60], text: "Bonjour" } });
    run(e, { op: "execute", command: "edit.deselect", params: {} });
    expect(run(e, { op: "hit", x: 100, y: 220, tol: 3 })).toMatchObject({ kind: "shape", text: true });
    run(e, { op: "pointer", event: { kind: "down", x: 100, y: 220, tol: 3 } });
    run(e, { op: "pointer", event: { kind: "up", x: 100, y: 220, tol: 3 } });
    const sel = run(e, { op: "overlay" }).selection;
    expect(sel).toHaveLength(1);
    expect(sel[0].handles).toHaveLength(8);
    run(e, { op: "pointer", event: { kind: "doubleClick", x: 100, y: 220, tol: 3 } });
    expect(run(e, { op: "overlay" }).text.caret).not.toBeNull();
    run(e, { op: "execute", command: "text.insert", params: { text: "X" } });
    expect(run(e, { op: "overlay" }).dirty).toBe(true);
    run(e, { op: "execute", command: "edit.undo", params: {} });
    expect(run(e, { op: "overlay" }).canRedo).toBe(true);
  });

  it("answers every call a host makes: show, masters, exports", async () => {
    const e = await engine();
    run(e, { op: "execute", command: "file.new", params: {} });
    run(e, { op: "execute", command: "insert.textBox", params: { rect: [60, 100, 400, 60], text: "Bonjour" } });
    run(e, { op: "execute", command: "slide.new", params: { layout: "blank", at: 1 } });
    expect(run(e, { op: "transitionBegin", index: 1, scale: 0.3 })).toBe(true);
    expect(run(e, { op: "showInfo", index: 0 })).toMatchObject({ steps: expect.any(Number), auto: expect.any(Array) });
    for (const call of [
      { op: "renderStep", index: 0, step: 0, t: 0, scale: 0.3 },
      { op: "renderShow", index: 0, step: 0, t: 0, plays: [], scale: 0.3 },
      { op: "renderTransition", index: 1, t: 0.5, scale: 0.3 },
      { op: "transitionFrame", t: 0.5 },
      { op: "renderLayout", master: 0, layout: -1, scale: 0.3 },
    ] satisfies Call[]) {
      const r = run(e, call);
      expect(r.rgba.length).toBe(r.width * r.height * 4);
    }
    const pics = run(e, { op: "transitionTextures" });
    expect(pics).toHaveLength(6);
    expect(pics[1].rgba.length).toBe(pics[1].width * pics[1].height * 4);
    expect(run(e, { op: "transitionMesh", t: 0.5 }).length % 16).toBe(0);
    expect(run(e, { op: "masters" })[0].layouts.length).toBeGreaterThan(1);
    expect(String.fromCharCode(...(run(e, { op: "exportPdf", params: { format: "pdf" } }) as Uint8Array).slice(0, 4))).toBe("%PDF");
    expect((run(e, { op: "exportPng", index: 0, scale: 0.5 }) as Uint8Array)[1]).toBe(0x50);
  });

  it("embeds a font file in the saved presentation", async () => {
    const e = await engine();
    run(e, { op: "execute", command: "file.new", params: {} });
    const inter = new Uint8Array(fs.readFileSync(new URL("../wasm/fonts/Inter-Regular.ttf", import.meta.url)));
    const r = run(e, { op: "embedFont", family: "Inter", faces: { regular: inter } });
    expect(r).toEqual({ family: "Inter", faces: ["regular"], skipped: [] });
    const bytes = run(e, { op: "save" }) as Uint8Array;
    const again = await engine();
    run(again, { op: "load", name: "f.pptx", bytes });
    expect(run(again, { op: "execute", command: "font.embedded", params: {} })).toEqual([{ family: "Inter", faces: ["regular"], drawable: true }]);
    // A face whose license forbids embedding is refused.
    const locked = inter.slice();
    const view = new DataView(locked.buffer);
    const n = view.getUint16(4);
    for (let i = 0; i < n; i++) if (String.fromCharCode(...locked.slice(12 + 16 * i, 16 + 16 * i)) === "OS/2") view.setUint16(view.getUint32(20 + 16 * i) + 8, 2);
    expect(() => e.handle({ op: "embedFont", family: "Locked", faces: { regular: locked } })).toThrowError(/restricted/);
  });

  it("opens a PowerPoint 97-2003 file and saves it as .pptx", async () => {
    // Made with this engine (text, shapes, a picture, notes), then saved as .ppt by LibreOffice.
    const ppt = new Uint8Array(fs.readFileSync(new URL("./media/libreoffice-deck.ppt", import.meta.url)));
    const e = await engine();
    run(e, { op: "load", name: "deck.ppt", bytes: ppt });
    const first = run(e, { op: "execute", command: "slide.inspect", params: { index: 0 } });
    expect(first.notes).toBe("Speaker notes for slide one");
    expect(first.shapes.map((s: { kind: string }) => s.kind)).toEqual(expect.arrayContaining(["shape", "picture"]));
    expect(first.shapes.find((s: { text?: string }) => s.text === "Legacy deck title")).toBeTruthy();
    expect(first.shapes.find((s: { preset?: string }) => s.preset === "ellipse").fill).toBe("#E13C35");
    expect(run(e, { op: "execute", command: "slide.inspect", params: { index: 1 } }).shapes[0].text).toBe("Second slide Ω é");
    const bytes = run(e, { op: "save" }) as Uint8Array;
    expect(String.fromCharCode(bytes[0]!, bytes[1]!)).toBe("PK");
    const again = await engine();
    run(again, { op: "load", name: "deck.pptx", bytes });
    expect(run(again, { op: "execute", command: "slide.inspect", params: { index: 0 } }).notes).toBe("Speaker notes for slide one");
  });

  it("reports a command that is not available as invalid", async () => {
    const e = await engine();
    expect(() => e.handle({ op: "execute", command: "text.insert", params: { text: "x" } })).toThrowError(/not available|no document/);
  });
});
