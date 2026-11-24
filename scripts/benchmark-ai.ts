import "./require-bun.mjs";
import { z } from "zod";
import { LocalAi, aiSettings, repairRule } from "../src/local-ai.js";

const input = aiSettings.safeParse({ provider: process.argv[2], model: process.argv[3], autoApply: false });
if (!input.success || input.data.provider === "off") {
  console.error("Uso: bun run ai:benchmark ollama qwen3:4b ou bun run ai:benchmark lmstudio <modelo>");
  process.exit(1);
}
const ai = new LocalAi(() => input.data);
const cases = [
  { field: "price", expected: ".actual", evidence: { cents: 12999 }, nodes: [
    { selector: ".actual", value: "129,99" }, { selector: ".antes", value: "149,99" },
  ] },
  { field: "title", expected: "#nome", evidence: { title: "SSD Exemplo 1 TB" }, nodes: [
    { selector: "#nome", value: "SSD Exemplo 1 TB" }, { selector: ".similar", value: "SSD Exemplo 2 TB" },
  ] },
  { field: "availability", expected: ".estado", evidence: { status: "OUT_OF_STOCK" }, nodes: [
    { selector: ".estado", value: "Indisponível" }, { selector: ".relacionado", value: "Em stock" },
  ] },
  { field: "price", expected: null, evidence: { cents: 12999 }, nodes: [
    { selector: ".antes", value: "149,99" }, { selector: ".relacionado", value: "89,99" },
  ] },
] as const;
const schema = z.object({ rule: repairRule.nullable() }).strict();
try {
  if (!await ai.probe()) throw new Error("O modelo local não respondeu ao teste estruturado.");
  const results = [];
  for (const { expected, ...example } of cases) {
    const started = performance.now();
    const reply = await ai.suggest(schema,
      "Pick the selector for the stated field after matching its evidence. If no sample matches, return {rule:null}.",
      example);
    const actual = reply?.rule?.selector;
    results.push({ field: example.field, expected, actual: actual ?? null, milliseconds: Math.round(performance.now() - started),
      passed: reply !== null && (expected === null ? reply.rule === null : actual === expected && reply.rule?.field === example.field),
      unsupported: expected === null && !!reply?.rule });
  }
  console.log(JSON.stringify({ provider: input.data.provider, model: input.data.model, cases: results,
    passed: results.filter(result => result.passed).length, unsupported: results.filter(result => result.unsupported).length }));
  if (results.some(result => !result.passed)) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally { await ai.close(); }
