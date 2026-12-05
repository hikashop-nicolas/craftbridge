import type { Call, CommandInfo, EmbedResult, ErrorCode, Hit, LoadInfo, Overlay, PointerEvent, MasterInfo, Rendered, SaveFormat, SaveReport, ShowInfo } from "./protocol";

/** The slice of the generated `Deck` class the engine uses. */
export interface WasmDeck {
  commands(): string;
  execute(id: string, params: string): string;
  open(name: string, bytes: Uint8Array): string;
  save(): Uint8Array;
  add_font(bytes: Uint8Array): string;
  render(index: number, scale: number, edit: boolean): { width: number; height: number; take_rgba(): Uint8Array; free?(): void };
  show_info(index: number): string;
  render_step(index: number, step: number, t: number, scale: number): { width: number; height: number; take_rgba(): Uint8Array; free?(): void };
  render_show(index: number, step: number, t: number, plays: string, scale: number): { width: number; height: number; take_rgba(): Uint8Array; free?(): void };
  transition_begin(index: number, scale: number): boolean;
  transition_frame(t: number): { width: number; height: number; take_rgba(): Uint8Array; free?(): void };
  transition_texture(slot: number): { width: number; height: number; take_rgba(): Uint8Array; free?(): void } | undefined;
  transition_mesh(t: number): Float32Array;
  render_transition(index: number, t: number, scale: number): { width: number; height: number; take_rgba(): Uint8Array; free?(): void };
  export_pdf(params: string): Uint8Array;
  export_png(index: number, scale: number): Uint8Array;
  masters(): string;
  render_layout(master: number, layout: number, scale: number): { width: number; height: number; take_rgba(): Uint8Array; free?(): void };
  set_tool(tool: string): void;
  pointer(event: string): string;
  hit(x: number, y: number, tol: number): string;
  overlay(): string;
  free?(): void;
}

export interface WasmModule {
  create(): WasmDeck;
}

/** Base64 for the engine's JSON parameters, in chunks so big font files fit the call stack. */
function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Bytes from the engine's base64 answers. */
function unbase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export class EngineError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export function toEngineError(e: unknown): EngineError {
  if (e instanceof EngineError) return e;
  const message = e instanceof Error ? e.message : String(e);
  return new EngineError(/^command .* is not available/.test(message) ? "invalid" : "failed", message);
}

/** Runs calls against one wasm `Deck`; the worker owns an instance. */
export class Engine {
  private deck: WasmDeck | null = null;

  constructor(private readonly wasm: WasmModule) {}

  /** The engine's own file as base64 plus what it lost, decoded. */
  private saveBytes(format: SaveFormat): SaveReport {
    const r = JSON.parse(this.need().execute("file.saveBytes", JSON.stringify({ format }))) as { data: string; lost?: string[] };
    return { bytes: unbase64(r.data), lost: r.lost ?? [] };
  }

  private need(): WasmDeck {
    this.deck ??= this.wasm.create();
    return this.deck;
  }

  handle(call: Call): { value: unknown; transfer?: ArrayBuffer[] } {
    try {
      return this.run(call);
    } catch (e) {
      throw toEngineError(e);
    }
  }

  private run(call: Call): { value: unknown; transfer?: ArrayBuffer[] } {
    switch (call.op) {
      case "open":
        this.need();
        return { value: null };
      case "load":
        return { value: JSON.parse(this.need().open(call.name, call.bytes)) as LoadInfo };
      case "commands":
        return { value: JSON.parse(this.need().commands()) as CommandInfo[] };
      case "execute":
        return { value: JSON.parse(this.need().execute(call.command, call.params === undefined ? "" : JSON.stringify(call.params))) as unknown };
      case "setTool":
        this.need().set_tool(JSON.stringify(call.tool));
        return { value: null };
      case "pointer":
        return { value: JSON.parse(this.need().pointer(JSON.stringify(call.event satisfies PointerEvent))) as unknown };
      case "hit":
        return { value: JSON.parse(this.need().hit(call.x, call.y, call.tol)) as Hit | null };
      case "overlay":
        return { value: JSON.parse(this.need().overlay()) as Overlay };
      case "render": {
        const r = this.need().render(call.index, call.scale, call.edit ?? false);
        const rgba = r.take_rgba();
        const out: Rendered = { width: r.width, height: r.height, rgba };
        r.free?.();
        return { value: out, transfer: [rgba.buffer as ArrayBuffer] };
      }
      case "showInfo":
        return { value: JSON.parse(this.need().show_info(call.index)) as ShowInfo };
      case "transitionBegin":
        return { value: this.need().transition_begin(call.index, call.scale) };
      case "transitionFrame": {
        const r = this.need().transition_frame(call.t);
        const rgba = r.take_rgba();
        const out: Rendered = { width: r.width, height: r.height, rgba };
        r.free?.();
        return { value: out, transfer: [rgba.buffer as ArrayBuffer] };
      }
      case "transitionTextures": {
        const textures: (Rendered | null)[] = [];
        const transfer: ArrayBuffer[] = [];
        for (let slot = 0; slot < 6; slot++) {
          const r = this.need().transition_texture(slot);
          if (!r) { textures.push(null); continue; }
          const rgba = r.take_rgba();
          textures.push({ width: r.width, height: r.height, rgba });
          transfer.push(rgba.buffer as ArrayBuffer);
          r.free?.();
        }
        return { value: textures, transfer };
      }
      case "transitionMesh": {
        const mesh = this.need().transition_mesh(call.t);
        return { value: mesh, transfer: [mesh.buffer as ArrayBuffer] };
      }
      case "renderStep":
      case "renderShow":
      case "renderTransition": {
        const d = this.need();
        const r = call.op === "renderStep" ? d.render_step(call.index, call.step, call.t, call.scale) : call.op === "renderShow" ? d.render_show(call.index, call.step, call.t, JSON.stringify(call.plays), call.scale) : d.render_transition(call.index, call.t, call.scale);
        const rgba = r.take_rgba();
        const out: Rendered = { width: r.width, height: r.height, rgba };
        r.free?.();
        return { value: out, transfer: [rgba.buffer as ArrayBuffer] };
      }
      case "exportPdf": {
        const bytes = this.need().export_pdf(JSON.stringify(call.params ?? {}));
        return { value: bytes, transfer: [bytes.buffer as ArrayBuffer] };
      }
      case "exportPng": {
        const bytes = this.need().export_png(call.index, call.scale);
        return { value: bytes, transfer: [bytes.buffer as ArrayBuffer] };
      }
      case "masters":
        return { value: JSON.parse(this.need().masters()) as MasterInfo[] };
      case "renderLayout": {
        const r = this.need().render_layout(call.master, call.layout, call.scale);
        const rgba = r.take_rgba();
        const out: Rendered = { width: r.width, height: r.height, rgba };
        r.free?.();
        return { value: out, transfer: [rgba.buffer as ArrayBuffer] };
      }
      case "save": {
        const bytes = call.format && call.format !== "pptx" ? this.saveBytes(call.format).bytes : this.need().save();
        return { value: bytes, transfer: [bytes.buffer as ArrayBuffer] };
      }
      case "saveReport": {
        const r = call.format !== "pptx" ? this.saveBytes(call.format) : { bytes: this.need().save(), lost: [] };
        return { value: r, transfer: [r.bytes.buffer as ArrayBuffer] };
      }
      case "addFont":
        return { value: JSON.parse(this.need().add_font(call.bytes)) as unknown };
      case "embedFont": {
        const params: Record<string, string | number> = { family: call.family };
        for (const [face, file] of Object.entries(call.faces)) {
          if (!file) continue;
          params[face] = base64(file instanceof Uint8Array ? file : file.bytes);
          if (!(file instanceof Uint8Array)) params[`${face}Index`] = file.index;
        }
        return { value: JSON.parse(this.need().execute("font.embed", JSON.stringify(params))) as EmbedResult };
      }
    }
  }
}
