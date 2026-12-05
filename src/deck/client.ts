import { EngineError } from "./engine";
import type { Call, CommandInfo, EmbeddedFontInfo, EmbedFaces, EmbedResult, Hit, LoadInfo, Overlay, PointerEvent, Rendered, MasterInfo, Reply, SaveFormat, SaveReport, ShowInfo, Tool, TriggerPlay } from "./protocol";

export { EngineError };
export type { CommandInfo, Hit, LoadInfo, Overlay, PointerEvent, Rendered, Tool };

export interface OpenOptions {
  /** A worker running `craftbridge/deck/worker`; one is created from `workerUrl` when omitted. */
  worker?: Worker;
  workerUrl?: string | URL;
  /** Where the browser finds deckcraft_wasm_bg.wasm, when the glue code cannot work it out. */
  wasmUrl?: string;
}

/** A presentation session (documents, undo history, tools). Every call runs in the worker. */
export class DeckSession {
  private nextId = 1;
  private pending = new Map<number, { resolve(v: unknown): void; reject(e: unknown): void }>();
  private closed = false;

  /** @internal */
  constructor(private readonly worker: Worker) {
    worker.addEventListener("message", (e: MessageEvent<Reply>) => {
      const waiting = this.pending.get(e.data.id);
      if (!waiting) return;
      this.pending.delete(e.data.id);
      if (e.data.ok) waiting.resolve(e.data.value);
      else waiting.reject(new EngineError(e.data.code, e.data.message));
    });
    worker.addEventListener("error", (e) => this.failAll(new EngineError("failed", e.message || "the worker failed")));
  }

  /** @internal */
  call<T>(call: Call, transfer: Transferable[] = []): Promise<T> {
    if (this.closed) return Promise.reject(new EngineError("failed", "the session is closed"));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.worker.postMessage({ ...call, id }, transfer);
    });
  }

  private failAll(error: EngineError): void {
    for (const waiting of this.pending.values()) waiting.reject(error);
    this.pending.clear();
  }

  /** Opens a .pptx (or DeckCraft) file as the active document. */
  load(name: string, bytes: Uint8Array): Promise<LoadInfo> {
    return this.call({ op: "load", name, bytes });
  }

  /** Every command the engine offers. */
  commands(): Promise<CommandInfo[]> {
    return this.call({ op: "commands" });
  }

  /** Runs a command (see `commands()`); what it answers. One finished command is one undo step. */
  execute<T = unknown>(id: string, params?: unknown): Promise<T> {
    return this.call({ op: "execute", command: id, params });
  }

  /** Picks the pointer tool (select, a shape to draw, a text box, ink). */
  async setTool(tool: Tool): Promise<void> {
    await this.call({ op: "setTool", tool });
  }

  /** A pointer event of the active tool, in slide points. */
  pointer<T = unknown>(event: PointerEvent): Promise<T> {
    return this.call({ op: "pointer", event });
  }

  hit(x: number, y: number, tol = 4): Promise<Hit | null> {
    return this.call({ op: "hit", x, y, tol });
  }

  /** The selection, the text being edited and the document's state, for the host to draw over the slide. */
  overlay(): Promise<Overlay> {
    return this.call({ op: "overlay" });
  }

  /** Draws slide `index` at `scale` device pixels per point. `edit` shows placeholder prompts. */
  render(index: number, scale: number, edit = false): Promise<Rendered> {
    return this.call({ op: "render", index, scale, edit });
  }

  /** The animation steps of slide `index` for a slide show. */
  showInfo(index: number): Promise<ShowInfo> {
    return this.call({ op: "showInfo", index });
  }

  /** Slide `index` at animation step `step`, `t` seconds into it (a step past the last: everything built). */
  renderStep(index: number, step: number, t: number, scale: number): Promise<Rendered> {
    return this.call({ op: "renderStep", index, step, t, scale });
  }

  /** [`renderStep`] with the playheads of triggered sequences, in the order their steps were started. */
  renderShow(index: number, step: number, t: number, plays: TriggerPlay[], scale: number): Promise<Rendered> {
    return this.call({ op: "renderShow", index, step, t, plays, scale });
  }

  /** Draws the slides of slide `index`'s transition once (false: a morph, which only `renderTransition` can draw). */
  transitionBegin(index: number, scale: number): Promise<boolean> {
    return this.call({ op: "transitionBegin", index, scale });
  }

  /** A frame (progress 0 to 1) of the transition `transitionBegin` prepared: only composites, so it is quick. */
  transitionFrame(t: number): Promise<Rendered> {
    return this.call({ op: "transitionFrame", t });
  }

  /** The pictures of the prepared transition (old, new, old and new background, old and new contents), for a GPU to draw. */
  transitionTextures(): Promise<(Rendered | null)[]> {
    return this.call({ op: "transitionTextures" });
  }

  /** The prepared transition's triangles at progress `t`: per triangle a texture slot, then three vertices of x, y, u, v, opacity. */
  transitionMesh(t: number): Promise<Float32Array> {
    return this.call({ op: "transitionMesh", t });
  }

  /** The frame of slide `index's transition at progress `t` (0 to 1). */
  renderTransition(index: number, t: number, scale: number): Promise<Rendered> {
    return this.call({ op: "renderTransition", index, t, scale });
  }

  /** The presentation as a PDF; `params` as for the engine's `file.export` (layout, perPage, slides, ...). */
  exportPdf(params: unknown = {}): Promise<Uint8Array> {
    return this.call({ op: "exportPdf", params });
  }

  /** Slide `index` as a PNG at `scale` pixels per point. */
  exportPng(index: number, scale: number): Promise<Uint8Array> {
    return this.call({ op: "exportPng", index, scale });
  }

  /** The masters and their layouts. */
  masters(): Promise<MasterInfo[]> {
    return this.call({ op: "masters" });
  }

  /** A layout (`layout` below zero: the master itself) as a picture. */
  renderLayout(master: number, layout: number, scale: number): Promise<Rendered> {
    return this.call({ op: "renderLayout", master, layout, scale });
  }

  /** The presentation as .pptx bytes, or as a PowerPoint 97-2003 .ppt file with `format: "ppt"`. */
  save(format?: SaveFormat): Promise<Uint8Array> {
    return this.call(format ? { op: "save", format } : { op: "save" });
  }

  /** Like `save`, and also lists what the format could not keep, so the host can ask before a lossy save. */
  saveReport(format: SaveFormat): Promise<SaveReport> {
    return this.call({ op: "saveReport", format });
  }

  /** Adds a font file (TTF, OTF, TTC) for rendering. */
  addFont(bytes: Uint8Array): Promise<unknown> {
    return this.call({ op: "addFont", bytes });
  }

  /** Embeds a family's font files in the presentation (saved with it); restricted faces are skipped. */
  embedFont(family: string, faces: EmbedFaces): Promise<EmbedResult> {
    return this.call({ op: "embedFont", family, faces });
  }

  /** Takes an embedded font out of the presentation. */
  unembedFont(family: string): Promise<{ removed: boolean }> {
    return this.execute("font.unembed", { family });
  }

  /** The fonts the presentation carries. */
  embeddedFonts(): Promise<EmbeddedFontInfo[]> {
    return this.execute("font.embedded", {});
  }

  close(): void {
    this.closed = true;
    this.failAll(new EngineError("failed", "the session is closed"));
    this.worker.terminate();
  }
}

/** Starts the engine in a worker. */
export async function openDeck(options: OpenOptions = {}): Promise<DeckSession> {
  const worker = options.worker ?? new Worker(options.workerUrl ?? new URL("./worker.js", import.meta.url), { type: "module" });
  const session = new DeckSession(worker);
  try {
    await session.call({ op: "open", wasmUrl: options.wasmUrl });
  } catch (e) {
    session.close();
    throw e;
  }
  return session;
}
