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

  it("edits a PowerPoint 97-2003 file and saves it back as .ppt", async () => {
    const ppt = new Uint8Array(fs.readFileSync(new URL("./media/libreoffice-deck.ppt", import.meta.url)));
    const e = await engine();
    run(e, { op: "load", name: "deck.ppt", bytes: ppt });
    run(e, { op: "execute", command: "insert.textBox", params: { rect: [60, 400, 400, 60], text: "Edited in place 42" } });
    const bytes = run(e, { op: "save", format: "ppt" }) as Uint8Array;
    // A compound file, not a zip package.
    expect([...bytes.slice(0, 4)]).toEqual([0xd0, 0xcf, 0x11, 0xe0]);
    const again = await engine();
    run(again, { op: "load", name: "deck.ppt", bytes });
    const first = run(again, { op: "execute", command: "slide.inspect", params: { index: 0 } });
    expect(first.notes).toBe("Speaker notes for slide one");
    expect(first.shapes.find((s: { text?: string }) => s.text === "Edited in place 42")).toBeTruthy();
    expect(run(again, { op: "execute", command: "slide.inspect", params: { index: 1 } }).shapes[0].text).toBe("Second slide Ω é");
  });

  it("names what a .ppt save leaves out", async () => {
    const ppt = new Uint8Array(fs.readFileSync(new URL("./media/libreoffice-deck.ppt", import.meta.url)));
    const e = await engine();
    run(e, { op: "load", name: "deck.ppt", bytes: ppt });
    expect(run(e, { op: "saveReport", format: "ppt" }).lost).toEqual([]);
    run(e, { op: "execute", command: "transition.set", params: { kind: "vortex", index: 0 } });
    const r = run(e, { op: "saveReport", format: "ppt" });
    expect(r.lost.length).toBeGreaterThan(0);
    expect([...r.bytes.slice(0, 4)]).toEqual([0xd0, 0xcf, 0x11, 0xe0]);
    expect(run(e, { op: "saveReport", format: "pptx" }).lost).toEqual([]);
  });

  it("says what a .ppt keeps, so a host offers only that", async () => {
    const e = await engine();
    run(e, { op: "execute", command: "file.new", params: {} });
    const caps = run(e, { op: "execute", command: "file.formatCaps", params: { format: "ppt" } });
    const ids = caps.transitions.map((t: { id: string }) => t.id);
    expect(ids).toContain("fade");
    expect(ids).not.toContain("vortex");
    expect(caps.commands).toContain("insert.chart");
    expect(run(e, { op: "execute", command: "file.formatCaps", params: { format: "pptx" } }).transitions).toBeNull();
  });

  it("saves OpenDocument presentations that reopen with the edit", async () => {
    const e = await engine();
    run(e, { op: "execute", command: "file.new", params: {} });
    run(e, { op: "execute", command: "insert.textBox", params: { rect: [60, 200, 400, 60], text: "Impress Ω é" } });
    const odp = run(e, { op: "save", format: "odp" }) as Uint8Array;
    expect(new TextDecoder().decode(odp.slice(38, 85))).toBe("application/vnd.oasis.opendocument.presentation");
    const fodp = run(e, { op: "save", format: "fodp" }) as Uint8Array;
    expect(new TextDecoder().decode(fodp.slice(0, 400))).toContain("<office:document");
    for (const [name, bytes] of [["a.odp", odp], ["a.otp", run(e, { op: "save", format: "otp" })], ["a.fodp", fodp]] as const) {
      const again = await engine();
      run(again, { op: "load", name, bytes });
      expect(JSON.stringify(run(again, { op: "execute", command: "slide.inspect", params: {} }).shapes), name).toContain("Impress Ω é");
    }    const caps = run(e, { op: "execute", command: "file.formatCaps", params: { format: "odp" } });
    expect(caps.commands).toEqual(["insert.zoom"]);
    expect(caps.transitions.map((t: { id: string }) => t.id)).not.toContain("morph");
  });

  it("draws a TIFF inside an EMF drawing from the host's PNG copy", async () => {
    const tiff = tinyTiff();
    const e = await engine();
    run(e, { op: "execute", command: "file.new", params: {} });
    run(e, { op: "execute", command: "slide.new", params: { layout: "blank" } });
    run(e, { op: "execute", command: "insert.picture", params: { name: "drawing.emf", data: b64(emfDrawing(tiff)), rect: [0, 0, 960, 540] } });
    const index = run(e, { op: "overlay" }).slides - 1;
    const blue = (r: { rgba: Uint8Array }) => r.rgba.filter((_, i) => i % 4 === 2 && r.rgba[i]! > 200 && r.rgba[i - 2]! < 50).length;
    const before = blue(run(e, { op: "render", index, scale: 0.25 }));
    const list = run(e, { op: "execute", command: "media.undecodable", params: {} });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ embedded: 0, contentType: "image/tiff" });
    run(e, { op: "execute", command: "media.setDisplay", params: { media: list[0].media, embedded: 0, data: b64(bluePng) } });
    expect(blue(run(e, { op: "render", index, scale: 0.25 }))).toBeGreaterThan(before);
    expect(run(e, { op: "execute", command: "media.undecodable", params: {} })).toEqual([]);
  });

  it("reports a command that is not available as invalid", async () => {
    const e = await engine();
    expect(() => e.handle({ op: "execute", command: "text.insert", params: { text: "x" } })).toThrowError(/not available|no document/);
  });
});

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const cat = (...parts: Uint8Array[]) => new Uint8Array(parts.flatMap((p) => [...p]));
const u32 = (...v: number[]) => new Uint8Array(new Uint32Array(v).buffer);
const f32 = (...v: number[]) => new Uint8Array(new Float32Array(v).buffer);

/** A 2 x 2 red RGB TIFF, uncompressed, one strip. */
function tinyTiff(): Uint8Array {
  const tag = (id: number, type: number, count: number, value: number) => cat(new Uint8Array(new Uint16Array([id, type]).buffer), u32(count, value));
  // The IFD ends at 122; three bits-per-sample values follow (122..128), then the strip (128..140).
  const entries = [tag(256, 3, 1, 2), tag(257, 3, 1, 2), tag(258, 3, 3, 122), tag(259, 3, 1, 1), tag(262, 3, 1, 2), tag(273, 4, 1, 128), tag(277, 3, 1, 3), tag(278, 3, 1, 2), tag(279, 4, 1, 12)];
  const strip = new Uint8Array([255, 0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0]);
  return cat(new TextEncoder().encode("II*\0"), u32(8), new Uint8Array([9, 0]), ...entries, u32(0), new Uint8Array(new Uint16Array([8, 8, 8]).buffer), strip);
}

/** A 100 x 50 px EMF+ drawing whose only record draws `img` (a compressed bitmap) over all of it. */
function emfDrawing(img: Uint8Array): Uint8Array {
  const plus = (type: number, flags: number, data: Uint8Array) => cat(new Uint8Array(new Uint16Array([type, flags]).buffer), u32(12 + data.length, data.length), data);
  let records = cat(plus(0x4001, 0, u32(0xdbc01002, 0, 96, 96)), plus(0x4008, 0x0500, cat(u32(0xdbc01002, 1, 2, 2, 0, 0, 1), img)), plus(0x401a, 0, cat(u32(0, 2), f32(0, 0, 2, 2), f32(0, 0, 100, 50))), plus(0x4002, 0, new Uint8Array()));
  records = cat(records, new Uint8Array((4 - (records.length % 4)) % 4));
  const comment = cat(u32(70, 16 + records.length, 4 + records.length), new TextEncoder().encode("EMF+"), records);
  const eof = u32(14, 20, 0, 16, 20);
  const total = 88 + comment.length + eof.length;
  const header = cat(u32(1, 88, 0, 0, 99, 49, 0, 0, 2646, 1323, 0x464d4520, 0x10000, total, 3), new Uint8Array([1, 0, 0, 0]), u32(0, 0, 0, 1920, 1080, 508, 286));
  return cat(header, comment, eof);
}

/** A 2 x 2 solid blue PNG. */
const bluePng = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEElEQVR4nGNgYPj/H4KhDAA/0gf5tBJPzQAAAABJRU5ErkJggg==", "base64"));
