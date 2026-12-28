import { createWorld, messageKey, step } from "./world.ts";
import type { Action, World } from "./world.ts";
import type { Config, Message } from "./raft.ts";

/** Every action that could matter in this state. */
export function enabled(w: World): Action[] {
  const out: Action[] = [];
  for (const n of w.nodes) {
    if (n.role === "leader") out.push(`P${n.id}`, `H${n.id}`);
    else out.push(`T${n.id}`);
    out.push(`C${n.id}`);
  }
  for (const k of new Set(w.net.map(messageKey))) out.push(`D${k}`, `R${k}`);
  return out;
}

function permutations(n: number): number[][] {
  if (n === 0) return [[]];
  return permutations(n - 1).flatMap((p) =>
    Array.from({ length: n }, (_, i) => p.toSpliced(i, 0, n - 1)),
  );
}

/**
 * Messages that can never have an effect again. Terms only grow, so a reply
 * from a term its receiver has left stays dead forever.
 */
function isDead(w: World, m: Message): boolean {
  const term = w.nodes[m.to]!.term;
  if (m.kind === "vote-res") {
    return (m.term <= term && !m.granted) || (m.term < term && w.cfg.bug !== "stale-votes");
  }
  return m.kind === "append-res" && m.term < term;
}

/** State under a renaming of the nodes. Which node is called N1 is irrelevant. */
function encode(w: World, to: readonly number[]): string {
  const from = new Array<number>(to.length);
  to.forEach((t, f) => (from[t] = f));
  const nodes = from.map((f) => {
    const n = w.nodes[f]!;
    const log = n.log.map((e) => e.term).join("");
    const vote = n.votedFor === null ? "-" : to[n.votedFor];
    const base = `${n.role[0]}${n.term}${vote}${log},${n.commit}`;
    if (n.role === "candidate") return base + "v" + n.votes.map((v) => to[v]!).sort().join("");
    if (n.role === "leader") return base + "n" + from.map((p) => (p === f ? "" : `${n.next[p]}${n.match[p]}`)).join(",");
    return base;
  });
  const net = w.net
    .filter((m) => !isDead(w, m))
    .map((m) => messageKey({ ...m, from: to[m.from]!, to: to[m.to]! } as Message))
    .sort();
  const ledger = w.ledger.map((c) => `${c.term}${c.during}`).join(",");
  return `${nodes.join("|")}#${net.join(" ")}#${ledger}`;
}

export interface Proof {
  /** A shortest failing schedule, or null if none exists within the depth reached. */
  readonly schedule: readonly Action[] | null;
  /** Every schedule up to this length was covered. */
  readonly depth: number;
  readonly states: number;
  readonly exhausted: boolean;
}

/**
 * Breadth-first model checking with symmetry reduction. The first violation it
 * meets is a provably shortest one, so it can referee the fuzzer.
 */
export function explore(cfg: Config, maxDepth: number, maxStates = Infinity): Proof {
  const perms = permutations(cfg.size);
  const canonical = (w: World) => {
    let best = "";
    for (const p of perms) {
      const s = encode(w, p);
      if (!best || s < best) best = s;
    }
    return best;
  };

  // Paths are kept apart from worlds so that explored worlds can be collected.
  interface Path {
    readonly via: Action;
    readonly parent: Path | null;
  }
  const trace = (path: Path): Action[] => {
    const out: Action[] = [];
    for (let at: Path | null = path; at; at = at.parent) out.unshift(at.via);
    return out;
  };

  const root = createWorld(cfg);
  const seen = new Set([canonical(root)]);
  let frontier: { world: World; path: Path | null }[] = [{ world: root, path: null }];
  for (let depth = 1; depth <= maxDepth; depth++) {
    const next: typeof frontier = [];
    for (const at of frontier) {
      for (const via of enabled(at.world)) {
        const world = step(at.world, via);
        if (!world) continue;
        const path = { via, parent: at.path };
        if (world.violation) return { schedule: trace(path), depth, states: seen.size, exhausted: false };
        const key = canonical(world);
        if (seen.has(key)) continue;
        if (seen.size >= maxStates) return { schedule: null, depth: depth - 1, states: seen.size, exhausted: false };
        seen.add(key);
        next.push({ world, path });
      }
    }
    frontier = next;
  }
  return { schedule: null, depth: maxDepth, states: seen.size, exhausted: true };
}
