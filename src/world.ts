import * as raft from "./raft.ts";
import type { Config, Entry, Message, RaftNode } from "./raft.ts";

// The whole cluster plus the network, advanced one explicit action at a time.
//
//   T1  node 1's election timer fires      C1  node 1 crashes and restarts
//   P1  a client proposes to leader 1      H1  leader 1 sends heartbeats
//   D…  deliver a message                  R…  deliver it, but keep a copy
//
// Loss, delay and reordering need no actions of their own: a lost message is
// one that is never delivered.
export type Action = string;

export interface Committed {
  readonly term: number;
  readonly val: string;
  /** Term in which the entry was committed, not the term it was created in. */
  readonly during: number;
}

export interface Violation {
  readonly rule: "Election Safety" | "Log Matching" | "Leader Completeness" | "State Machine Safety";
  readonly detail: string;
  readonly nodes: readonly number[];
}

export interface World {
  readonly cfg: Config;
  readonly nodes: readonly RaftNode[];
  readonly net: readonly Message[];
  /** What an all-seeing observer knows to be committed. */
  readonly ledger: readonly Committed[];
  readonly proposals: number;
  readonly violation: Violation | null;
}

export function createWorld(cfg: Config): World {
  return {
    cfg,
    nodes: Array.from({ length: cfg.size }, (_, i) => raft.createNode(i, cfg)),
    net: [],
    ledger: [],
    proposals: 0,
    violation: null,
  };
}

/**
 * Names a message by content, not by send order. Deleting an earlier action
 * then leaves later ones meaning the same thing, which shrinking depends on.
 */
export function messageKey(m: Message): string {
  const head = `${m.from}${m.to}.${m.term}`;
  switch (m.kind) {
    case "vote-req":
      return `q${head}.${m.lastIndex}.${m.lastTerm}`;
    case "vote-res":
      return `v${head}.${m.granted ? "y" : "n"}`;
    case "append-req":
      return `a${head}.${m.prevIndex}.${m.prevTerm}.${m.entries.map((e) => e.term).join("-")}.${m.commit}`;
    case "append-res":
      return `k${head}.${m.ok ? "y" : "n"}.${m.index}`;
  }
}

/** Apply an action. Returns null if it is meaningless in this state. */
export function step(w: World, action: Action): World | null {
  if (w.violation) return null;
  const op = action[0];
  const arg = action.slice(1);

  if (op === "D" || op === "R") {
    const at = w.net.findIndex((m) => messageKey(m) === arg);
    if (at < 0) return null;
    const m = w.net[at]!;
    const net = op === "R" ? w.net : w.net.toSpliced(at, 1);
    return settle(w, net, raft.receive(w.nodes[m.to]!, m, w.cfg));
  }

  const n = /^\d$/.test(arg) ? w.nodes[Number(arg)] : undefined;
  if (!n) return null;
  switch (op) {
    case "T":
      return n.role === "leader" ? null : settle(w, w.net, raft.timeout(n, w.cfg));
    case "C":
      return settle(w, w.net, [raft.crash(n, w.cfg), []]);
    case "H":
      return n.role === "leader" ? settle(w, w.net, raft.heartbeat(n, w.cfg)) : null;
    case "P":
      return n.role === "leader"
        ? settle({ ...w, proposals: w.proposals + 1 }, w.net, raft.propose(n, label(w.proposals), w.cfg))
        : null;
    default:
      return null;
  }
}

const label = (i: number): string =>
  String.fromCharCode(97 + (i % 26)) + (i >= 26 ? Math.floor(i / 26) : "");

function settle(w: World, net: readonly Message[], [n, sent]: raft.Step): World {
  const nodes = w.nodes.with(n.id, n);
  const before = w.nodes[n.id]!;
  const { ledger, violation } = observe(w, nodes, before, n);
  return { ...w, nodes, net: sent.length ? [...net, ...sent] : net, ledger, violation };
}

/** Check the paper's four safety properties (Figure 3) against the node that changed. */
function observe(
  w: World,
  nodes: readonly RaftNode[],
  before: RaftNode,
  n: RaftNode,
): Pick<World, "ledger" | "violation"> {
  const name = (id: number) => `N${id + 1}`;
  let ledger = w.ledger;
  const fail = (rule: Violation["rule"], detail: string, ids: number[]) => ({
    ledger,
    violation: { rule, detail, nodes: ids },
  });

  if (n.role === "leader" && before.role !== "leader") {
    const rival = nodes.find((o) => o.id !== n.id && o.role === "leader" && o.term === n.term);
    if (rival) {
      return fail("Election Safety", `${name(rival.id)} and ${name(n.id)} both lead term ${n.term}.`, [rival.id, n.id]);
    }
    // A stale candidate may still win an old term, so only commits made in
    // earlier terms have to be present.
    const lost = ledger.findIndex((c, i) => c.during < n.term && raft.termAt(n.log, i + 1) !== c.term);
    if (lost >= 0) {
      return fail(
        "Leader Completeness",
        `"${ledger[lost]!.val}" was committed at index ${lost + 1}, but new leader ${name(n.id)} does not have it.`,
        [n.id],
      );
    }
  }

  if (n.log !== before.log) {
    for (const o of nodes) {
      if (o.id !== n.id && !logsMatch(n.log, o.log)) {
        return fail(
          "Log Matching",
          `${name(n.id)} and ${name(o.id)} agree on an entry but not on everything before it.`,
          [n.id, o.id],
        );
      }
    }
  }

  for (let i = 1; i <= n.commit; i++) {
    const mine = n.log[i - 1];
    const seen = ledger[i - 1];
    if (!seen && mine) {
      ledger = [...ledger, { ...mine, during: n.term }];
    } else if (seen && mine?.term !== seen.term) {
      return fail(
        "State Machine Safety",
        `Index ${i} is committed as "${seen.val}", but ${name(n.id)} applied "${mine?.val ?? "nothing"}".`,
        [n.id],
      );
    }
  }
  return { ledger, violation: null };
}

function logsMatch(a: readonly Entry[], b: readonly Entry[]): boolean {
  let i = Math.min(a.length, b.length) - 1;
  while (i >= 0 && a[i]!.term !== b[i]!.term) i--;
  for (; i >= 0; i--) if (a[i]!.term !== b[i]!.term) return false;
  return true;
}

export interface Replay {
  readonly world: World;
  /** The actions that had an effect. */
  readonly applied: readonly Action[];
}

/** Run a schedule from scratch, skipping actions that no longer make sense. */
export function replay(cfg: Config, schedule: readonly Action[]): Replay {
  let world = createWorld(cfg);
  const applied: Action[] = [];
  for (const a of schedule) {
    const next = step(world, a);
    if (!next) continue;
    world = next;
    applied.push(a);
    if (world.violation) break;
  }
  return { world, applied };
}
