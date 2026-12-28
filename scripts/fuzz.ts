import { hunt } from "../src/fuzz.ts";
import { levels } from "../src/levels.ts";

const runs = Number(process.argv[2] ?? 20_000);
for (const { id, size, bug } of levels) {
  const start = performance.now();
  const r = hunt({ size, bug }, runs);
  const secs = ((performance.now() - start) / 1000).toFixed(1);
  const found = r.best ? `${r.failures} failures, ${r.raw!.length} -> ${r.best.length} moves` : "no violation";
  console.log(`${id.padEnd(18)} ${r.runs} runs, ${r.steps} steps, ${secs}s: ${found}`);
  if (r.best) console.log(`  ${r.best.join(" ")}`);
}
