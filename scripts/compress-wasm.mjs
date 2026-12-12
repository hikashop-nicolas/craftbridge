// Writes <module>.br next to each engine module given: brotli at its strongest, about 5 MB less
// than the deflate an APK applies. The workers decode it once (src/engine-source.ts).
import { readFileSync, writeFileSync } from "node:fs";
import { brotliCompressSync, constants } from "node:zlib";

for (const file of process.argv.slice(2)) {
  const raw = readFileSync(file);
  const br = brotliCompressSync(raw, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: 11,
      [constants.BROTLI_PARAM_LGWIN]: 24,
      [constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
    },
  });
  writeFileSync(`${file}.br`, br);
  console.log(`${file}.br: ${(raw.length / 1048576).toFixed(2)} MB -> ${(br.length / 1048576).toFixed(2)} MB`);
}
