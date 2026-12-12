// brotli.js's decoder alone (the package's index also pulls in its large encoder).
declare module "brotli/decompress" {
  export default function decompress(buffer: Uint8Array, outSize?: number): Uint8Array<ArrayBuffer>;
}
