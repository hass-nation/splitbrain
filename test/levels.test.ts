import assert from "node:assert/strict";
import { test } from "node:test";
import { explore } from "../src/explore.ts";
import { levels } from "../src/levels.ts";
import { replay } from "../src/world.ts";

for (const { id, bug, size, solution } of levels.filter((l) => l.bug)) {
  test(`${id}: the solution breaks it, using every move`, () => {
    const r = replay({ size, bug }, solution);
    assert.ok(r.world.violation);
    assert.deepEqual(r.applied, solution);
  });

  test(`${id}: the same schedule does not break real Raft`, () => {
    assert.equal(replay({ size, bug: null }, solution).world.violation, null);
  });
}

// The two remaining proofs take longer; run them with `npm run prove`.
for (const { id, bug, size, solution } of levels.filter((l) => l.proven && l.solution.length < 9)) {
  test(`${id}: model checking finds nothing shorter`, () => {
    assert.equal(explore({ size, bug }, solution.length).schedule?.length, solution.length);
  });
}
