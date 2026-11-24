import "./require-bun.mjs";
import tailwind from "bun-plugin-tailwind";
import { dirname, join } from "node:path";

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
