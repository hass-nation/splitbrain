import assert from "node:assert/strict";
import { test } from "node:test";
import { hunt, randomRun, shrink } from "../src/fuzz.ts";
import { levels } from "../src/levels.ts";
import { replay } from "../src/world.ts";

test("a seed always gives the same run", () => {
  const cfg = { size: 3, bug: null };
  assert.deepEqual(randomRun(cfg, 7), randomRun(cfg, 7));
  assert.notDeepEqual(randomRun(cfg, 7).schedule, randomRun(cfg, 8).schedule);
});

for (const size of [3, 4, 5]) {
  test(`unmodified Raft with ${size} nodes survives 20,000 random runs`, () => {
    assert.equal(hunt({ size, bug: null }, 20_000).failures, 0);
  });
}

// commit-old-term fails about once in 30,000 runs, too rare to assert here.
for (const { id, bug, size } of levels.filter((l) => l.bug && l.bug !== "commit-old-term")) {
  test(`${id}: the fuzzer finds it, and shrinking leaves only needed moves`, () => {
    const cfg = { size, bug };
    let seed = 1;
    while (!randomRun(cfg, seed).world.violation) assert.ok(++seed < 5_000, "not found");
    const small = shrink(cfg, randomRun(cfg, seed).schedule);
    assert.ok(replay(cfg, small).world.violation);
    small.forEach((_, i) => assert.equal(replay(cfg, small.toSpliced(i, 1)).world.violation, null));
  });
}
