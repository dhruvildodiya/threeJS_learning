// Puts a .br next to every built file that gets clearly smaller. The server
// sends those, which cuts the first load by more than half.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";

const brotli = promisify(zlib.brotliCompress);
const dist = path.join(import.meta.dirname, "dist");

const files = readdirSync(dist, { recursive: true, encoding: "utf8" })
  .map((file) => path.join(dist, file))
  .filter((file) => /\.(js|css|html|glb|gltf)$/.test(file));

let before = 0;
let after = 0;
await Promise.all(
  files.map(async (file) => {
    const data = readFileSync(file);
    const packed = await brotli(data, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 },
    });
    const isWorthIt = packed.length < data.length * 0.9;
    if (isWorthIt) {
      writeFileSync(`${file}.br`, packed);
    }
    before += statSync(file).size;
    after += isWorthIt ? packed.length : data.length;
  })
);
const mb = (bytes) => (bytes / 1e6).toFixed(1);
console.log(`Compressed ${files.length} files: ${mb(before)} MB to ${mb(after)} MB`);
