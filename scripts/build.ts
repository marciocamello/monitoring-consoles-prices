import "./require-bun.mjs";
import tailwind from "bun-plugin-tailwind";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { deflateSync } from "node:zlib";

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(Buffer.from(type, "ascii"), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function renderIconPng(size: number): Uint8Array {
  const raw = new Uint8Array(size * (size * 4 + 1));
  const half = (size - 1) / 2;
  const radius = size * 0.22;
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x++) {
      const idx = row + 1 + x * 4;
      const dx = Math.max(0, Math.abs(x - half) - (half - radius));
      const dy = Math.max(0, Math.abs(y - half) - (half - radius));
      const inside = dx * dx + dy * dy <= radius * radius;
      if (!inside) continue;
      const distCenter = Math.hypot(x - half, y - half);
      const ring = Math.abs(distCenter - size * 0.26) <= Math.max(1.1, size * 0.075);
      const dot = distCenter <= Math.max(1.2, size * 0.11);
      if (ring || dot) {
        raw[idx] = 255; raw[idx + 1] = 255; raw[idx + 2] = 255; raw[idx + 3] = 255;
      } else {
        raw[idx] = 45; raw[idx + 1] = 79; raw[idx + 2] = 224; raw[idx + 3] = 255;
      }
    }
  }
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, size);
  ihdrView.setUint32(4, size);
  ihdr[8] = 8; ihdr[9] = 6;
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", deflateSync(raw)), pngChunk("IEND", new Uint8Array(0))]);
}

const result = await Bun.build({
  entrypoints: ["./web/index.html"],
  outdir: "./dist/ui",
  target: "browser",
  minify: true,
  env: "disable",
  plugins: [tailwind],
});
if (!result.success) {
  for (const error of result.logs) console.error(error);
  process.exitCode = 1;
} else {
  // Bun inlines CSS fonts as data: URIs, which the dashboard CSP (font-src 'self') refuses.
  // Move each inlined font to its own file next to the stylesheet.
  for (const output of result.outputs.filter(output => output.path.endsWith(".css"))) {
    const css = await Bun.file(output.path).text();
    const fonts = new Map<string, string>();
    const rewritten = css.replace(/url\(["']?data:font\/(woff2?);base64,([A-Za-z0-9+/=]+)["']?\)/g, (_, format: string, data: string) => {
      const name = "font-" + Bun.hash(data).toString(36) + "." + format;
      fonts.set(name, data);
      return "url(" + name + ")";
    });
    for (const [name, data] of fonts) await Bun.write(join(dirname(output.path), name), Buffer.from(data, "base64"));
    if (fonts.size) await Bun.write(output.path, rewritten);
  }
}

const extPopup = await Bun.build({
  entrypoints: ["./extension/popup.html"],
  outdir: "./dist/extension",
  target: "browser",
  minify: true,
  env: "disable",
});
const extBg = await Bun.build({
  entrypoints: ["./extension/background.ts"],
  outdir: "./dist/extension",
  target: "browser",
  minify: true,
  env: "disable",
});
if (!extPopup.success || !extBg.success) {
  for (const error of [...extPopup.logs, ...extBg.logs]) console.error(error);
  process.exitCode = 1;
} else {
  await Bun.write("./dist/extension/manifest.json", Bun.file("./extension/manifest.json"));
  mkdirSync("./dist/extension/icons", { recursive: true });
  for (const size of [16, 48, 128]) {
    await Bun.write(`./dist/extension/icons/icon-${size}.png`, renderIconPng(size));
  }
}
