import { explore } from "../src/explore.ts";
import { levels } from "../src/levels.ts";

// usage: npm run prove -- [level] [max depth] [max states]
const [only, depth = "12", states = "2000000"] = process.argv.slice(2);
for (const { id, size, bug } of levels) {
  if (only && only !== "all" && only !== id) continue;
  const start = performance.now();
  const p = explore({ size, bug }, Number(depth), Number(states));
  const secs = ((performance.now() - start) / 1000).toFixed(1);
  const verdict = p.schedule
    ? `shortest break is ${p.schedule.length} moves\n  ${p.schedule.join(" ")}`
    : `no break within ${p.depth} moves`;
  console.log(`${id}: ${p.states} states, ${secs}s: ${verdict}`);
}
