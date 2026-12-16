# craftbridge

Browser bindings for the [ArtCraft](https://github.com/storytold) engines, so a web page with its
own interface can use them. It carries no interface of its own.

Today: the **PDF engine** of [PdfCraft](https://github.com/storytold/pdfcraft), compiled to
WebAssembly and driven from a Web Worker. A page opens a PDF from bytes, draws pages and tiles to
RGBA, lists and rewrites text blocks, moves, rotates, inserts and deletes pages, undoes and
redoes, and saves. It is the PDF engine of [Omnitext](https://hikashop-nicolas.github.io/omnitext/).

Status: early. The API will change until Omnitext ships on it.

## How the pieces fit

- The engine stays in the PdfCraft repository. The Rust side of this bridge, `apps/pdfcraft-wasm`,
  is proposed upstream; until it is merged it lives on the `carry` branch of
  [hikashop-nicolas/pdfcraft](https://github.com/hikashop-nicolas/pdfcraft), a thin fork rebased on
  upstream.
- `pdfcraft.rev` pins the exact fork commit this repository builds. A build is reproducible: same
  commit, same Cargo.lock, same wasm-bindgen, same Rust (`rust-toolchain.toml`, which rustup honours).
- `npm run build:wasm` checks out that commit, builds the wasm and writes `wasm/pdf/`. It needs a
  Rust toolchain with the `wasm32-unknown-unknown` target, `wasm-bindgen-cli` at the version in the
  engine's Cargo.lock, and (optionally) `wasm-opt`.
- `src/pdf/` is the TypeScript side: a worker that owns the wasm module and a small promise API.
- Each build also writes the module brotli-compressed (`*_bg.wasm.br`), and the workers load that copy:
  it is about 30% smaller than the deflate an APK or a web server applies. The glue has no default
  module path, so a bundler emits only the `.br`. A worker decodes it once and keeps the plain module
  in Cache Storage (`src/engine-source.ts`). The plain `.wasm` stays in `wasm/` for Node tests.

## Fonts

The engine draws added text, headers, footers, watermarks and edited text in Cyrillic, Greek, Japanese and
Chinese from fonts built into the wasm, as vector glyphs (no font file ends up in the PDF):

- Latin, Greek and Cyrillic: Inter, bundled with the engine.
- Japanese: BIZ UDPGothic from [craft-fonts](https://github.com/storytold/craft-fonts), pinned in `craft-fonts.rev`.
- Chinese: `fonts/omnitext-hans/`, a subset of Noto Sans CJK SC (GB 2312 for Simplified Chinese, and the hanzi of
  Big5 for Traditional), made by `scripts/make-hans-subset.py`. SIL OFL 1.1, renamed as the licence asks.
- Arabic, Hebrew, Thai and Devanagari come from craft-fonts too.

`npm run build:wasm` assembles these into the engine's font input. Korean and the other scripts have no face yet.

`wasm/fonts/` also serves files that code outside the engines fetches on first use (`deckFontUrls`): the Japanese,
Korean and Chinese faces, and Inter (Latin, Greek, Cyrillic), Noto Sans Arabic, Hebrew and Thai from
craft-fonts, unmodified, all SIL OFL 1.1. Each file has its licence beside it (`<name>.OFL.txt`), for hosts to ship
with it.

## Use

```ts
import { openPdf } from "craftbridge/pdf";

const pdf = await openPdf(bytes, { password });
const { width, height, rgba } = await pdf.render(0, 2);
await pdf.editTextBlock(0, 0, "New text");
const saved = await pdf.save();
pdf.close();
```

## Licence

MIT. The engines have their own licences (PdfCraft is MIT OR Apache-2.0). The ArtCraft name and
logos are trademarks of their owners and are not used here.

## Keeping the engine fork current

The engine is PdfCraft's `main` plus our `carry` branch (fixes not yet merged upstream). `scripts/sync-upstream.sh` merges
upstream's main into a scratch `carry-next`, builds the wasm and runs the tests of the crates we change; the weekly
workflow `.github/workflows/upstream-sync.yml` runs it and opens an issue when it conflicts or fails. `--push` publishes
`carry-next` to the fork; taking it means fast-forwarding `carry`, putting the new hash in `pdfcraft.rev` and running
`npm test` against a fresh `npm run build:wasm`. That run includes `test/corpus.test.ts`: real documents (IRS XFA forms, a
55-page report, a journal article, a Japanese PDF, PDF 2.0) opened, drawn, edited, filled and saved through the engine; see
`test/corpus/README.md`. Sending our patches upstream keeps the merge small.

