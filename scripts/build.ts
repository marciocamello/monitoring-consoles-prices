import "./require-bun.mjs";
import tailwind from "bun-plugin-tailwind";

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
}
