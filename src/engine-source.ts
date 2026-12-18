// The engines ship brotli-compressed (scripts/compress-wasm.mjs). A worker decodes its module once
// and keeps the plain copy in Cache Storage, so later opens stream-compile from there.
import { decompress } from "brotli/decompress";

const CACHE = "craftbridge-engines";

/** An engine's name in a URL, without the hash a bundler adds: "pdfcraft_wasm_bg". */
const engineName = (url: string): string => (url.split("/").pop() ?? "").split("_bg")[0];

/** The module at `url` (a .wasm.br) as a Response that wasm-bindgen's init stream-compiles. */
export async function engineModule(url: URL): Promise<Response> {
  const key = url.href;
  const cache = typeof caches === "undefined" ? null : await caches.open(CACHE).catch(() => null);
  const hit = await cache?.match(key);
  if (hit) return hit;
  const res = await fetch(key);
  if (!res.ok) throw new Error(`the engine did not download (${res.status})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  // A server that sends .br with Content-Encoding: br has the browser decode it already.
  const isWasm = bytes[0] === 0 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6d;
  const plain = isWasm ? bytes : (decompress(bytes) as Uint8Array<ArrayBuffer>);
  const module = new Response(plain, { headers: { "content-type": "application/wasm" } });
  if (cache) {
    await cache.put(key, module.clone()).catch(() => {});
    // An update leaves the previous build of this engine behind: drop it.
    for (const old of await cache.keys())
      if (old.url !== key && engineName(old.url) === engineName(key)) void cache.delete(old);
  }
  return module;
}
