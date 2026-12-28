import { createWorld, messageKey, replay, step } from "./world.ts";
import type { Action, World } from "./world.ts";
import type { Config } from "./raft.ts";

/** mulberry32: small, fast, and identical in Node and every browser. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One random run. The action mix is itself drawn from the seed (swarm testing,
 * Groce et al. 2012): a run with many crashes and no duplicates reaches
 * different corners than one average mix ever would.
 */
export function randomRun(cfg: Config, seed: number, maxSteps = 80): { schedule: Action[]; world: World } {
  const rand = rng(seed);
  const weight = { D: 6 + 6 * rand(), R: 2 * rand(), T: 0.3 + 2 * rand(), C: rand(), P: 2 * rand(), H: 2 * rand() };
  const fresh = rand(); // how strongly to prefer recently sent messages
  const total = Object.values(weight).reduce((a, b) => a + b, 0);

  let world = createWorld(cfg);
  const schedule: Action[] = [];
  for (let i = 0; i < maxSteps && !world.violation; i++) {
    let pick = rand() * total;
    let op = "D";
    for (const [k, v] of Object.entries(weight)) {
      op = k;
      if ((pick -= v) < 0) break;
    }
    let action: Action;
    if (op === "D" || op === "R") {
      if (!world.net.length) continue;
      const back = Math.floor(rand() ** (1 + 3 * fresh) * world.net.length);
      action = op + messageKey(world.net[world.net.length - 1 - back]!);
    } else {
      action = op + Math.floor(rand() * cfg.size);
    }
    const next = step(world, action);
    if (!next) continue;
    world = next;
    schedule.push(action);
  }
  return { schedule, world };
}

/**
 * Delta debugging (Zeller & Hildebrandt 2002). The result is 1-minimal:
 * removing any single action makes the failure disappear.
 */
export function shrink(cfg: Config, failing: readonly Action[]): Action[] {
  const attempt = (s: readonly Action[]): Action[] | null => {
    const r = replay(cfg, s);
    return r.world.violation ? [...r.applied] : null;
  };
  let best = attempt(failing);
  if (!best) throw new Error("shrink() needs a schedule that fails");

  let chunk = Math.ceil(best.length / 2);
  for (;;) {
    let removed = false;
    for (let at = 0; at < best.length; ) {
      const smaller = attempt(best.toSpliced(at, chunk));
      if (smaller) {
        best = smaller;
        removed = true;
      } else {
        at += chunk;
      }
    }
    if (chunk > 1) chunk = Math.ceil(chunk / 2);
    else if (!removed) return best;
  }
}

export interface Hunt {
  readonly runs: number;
  readonly steps: number;
  readonly failures: number;
  /** First failing schedule as found, before shrinking. */
  readonly raw: readonly Action[] | null;
  readonly best: readonly Action[] | null;
}

/** Fuzz `runs` seeds, shrink the first `maxShrinks` failures, keep the shortest. */
export function hunt(cfg: Config, runs: number, firstSeed = 1, maxShrinks = 100): Hunt {
  let steps = 0;
  let failures = 0;
  let raw: Action[] | null = null;
  let best: Action[] | null = null;
  for (let seed = firstSeed; seed < firstSeed + runs; seed++) {
    const r = randomRun(cfg, seed);
    steps += r.schedule.length;
    if (!r.world.violation) continue;
    failures++;
    raw ??= r.schedule;
    if (failures > maxShrinks) continue;
    const small = shrink(cfg, r.schedule);
    if (!best || small.length < best.length) best = small;
  }
  return { runs, steps, failures, raw, best };
}
