// Raft's safety core as a pure function: (node, input) -> (node, messages).
// There are no clocks, sockets or randomness here. Everything nondeterministic
// lives in the schedule, which is what makes runs replayable and shrinkable.

export type Bug =
  | "even-quorum"
  | "forget-vote"
  | "stale-votes"
  | "skip-log-check"
  | "skip-prev-check"
  | "blind-truncate"
  | "commit-old-term";

export interface Config {
  readonly size: number;
  readonly bug: Bug | null;
}

/** `val` is a display label. Entries are identified by (index, term). */
export interface Entry {
  readonly term: number;
  readonly val: string;
}

export type Role = "follower" | "candidate" | "leader";

export interface RaftNode {
  readonly id: number;
  // Persistent: survives a crash.
  readonly term: number;
  readonly votedFor: number | null;
  readonly log: readonly Entry[];
  // Volatile: lost in a crash.
  readonly role: Role;
  readonly commit: number;
  readonly votes: readonly number[];
  readonly next: readonly number[];
  readonly match: readonly number[];
}

interface Envelope {
  readonly from: number;
  readonly to: number;
  readonly term: number;
}

export type Message = Envelope &
  (
    | { readonly kind: "vote-req"; readonly lastIndex: number; readonly lastTerm: number }
    | { readonly kind: "vote-res"; readonly granted: boolean }
    | {
        readonly kind: "append-req";
        readonly prevIndex: number;
        readonly prevTerm: number;
        readonly entries: readonly Entry[];
        readonly commit: number;
      }
    | {
        readonly kind: "append-res";
        readonly ok: boolean;
        /** On success the last replicated index; on failure the rejected prevIndex. */
        readonly index: number;
      }
  );

export type Step = readonly [RaftNode, readonly Message[]];

export function createNode(id: number, cfg: Config): RaftNode {
  return {
    id,
    term: 0,
    votedFor: null,
    log: [],
    role: "follower",
    commit: 0,
    votes: [],
    next: new Array<number>(cfg.size).fill(1),
    match: new Array<number>(cfg.size).fill(0),
  };
}

export function quorum(cfg: Config): number {
  return cfg.bug === "even-quorum" ? Math.ceil(cfg.size / 2) : Math.floor(cfg.size / 2) + 1;
}

/** Term of the entry at a 1-based index; index 0 is the empty prefix. */
export function termAt(log: readonly Entry[], index: number): number {
  return log[index - 1]?.term ?? 0;
}

const peers = (n: RaftNode, cfg: Config): number[] =>
  Array.from({ length: cfg.size }, (_, i) => i).filter((i) => i !== n.id);

function appendTo(n: RaftNode, to: number): Message {
  const prevIndex = n.next[to]! - 1;
  return {
    kind: "append-req",
    from: n.id,
    to,
    term: n.term,
    prevIndex,
    prevTerm: termAt(n.log, prevIndex),
    entries: n.log.slice(prevIndex),
    commit: n.commit,
  };
}

/** Send every peer whatever it is missing. With nothing missing this is a heartbeat. */
export function heartbeat(n: RaftNode, cfg: Config): Step {
  return [n, peers(n, cfg).map((p) => appendTo(n, p))];
}

/** The election timer fired: stand for election in a new term. */
export function timeout(n: RaftNode, cfg: Config): Step {
  const c: RaftNode = {
    ...n,
    term: n.term + 1,
    role: "candidate",
    votedFor: n.id,
    votes: [n.id],
  };
  const lastIndex = c.log.length;
  return [
    c,
    peers(c, cfg).map((to) => ({
      kind: "vote-req",
      from: c.id,
      to,
      term: c.term,
      lastIndex,
      lastTerm: termAt(c.log, lastIndex),
    })),
  ];
}

/** A client hands the leader a command. */
export function propose(n: RaftNode, val: string, cfg: Config): Step {
  return heartbeat({ ...n, log: [...n.log, { term: n.term, val }] }, cfg);
}

/** Crash and restart: only persistent state comes back. */
export function crash(n: RaftNode, cfg: Config): RaftNode {
  return {
    ...createNode(n.id, cfg),
    term: n.term,
    votedFor: cfg.bug === "forget-vote" ? null : n.votedFor,
    log: n.log,
  };
}

export function receive(node: RaftNode, m: Message, cfg: Config): Step {
  // Any message from a newer term demotes us before it is handled.
  const n: RaftNode =
    m.term > node.term
      ? { ...node, term: m.term, role: "follower", votedFor: null, votes: [] }
      : node;

  switch (m.kind) {
    case "vote-req":
      return onVoteRequest(n, m, cfg);
    case "vote-res":
      return onVoteResponse(n, m, cfg);
    case "append-req":
      return onAppendRequest(n, m, cfg);
    case "append-res":
      return onAppendResponse(n, m, cfg);
  }
}

type Of<K extends Message["kind"]> = Extract<Message, { kind: K }>;

function onVoteRequest(n: RaftNode, m: Of<"vote-req">, cfg: Config): Step {
  const lastTerm = termAt(n.log, n.log.length);
  // §5.4.1: only vote for a candidate whose log is at least as complete as ours.
  const upToDate =
    cfg.bug === "skip-log-check" ||
    m.lastTerm > lastTerm ||
    (m.lastTerm === lastTerm && m.lastIndex >= n.log.length);
  const granted =
    m.term === n.term && upToDate && (n.votedFor === null || n.votedFor === m.from);
  return [
    granted ? { ...n, votedFor: m.from } : n,
    [{ kind: "vote-res", from: n.id, to: m.from, term: n.term, granted }],
  ];
}

function onVoteResponse(n: RaftNode, m: Of<"vote-res">, cfg: Config): Step {
  const current = m.term === n.term || cfg.bug === "stale-votes";
  if (n.role !== "candidate" || !m.granted || !current || n.votes.includes(m.from)) return [n, []];

  const votes = [...n.votes, m.from].sort();
  if (votes.length < quorum(cfg)) return [{ ...n, votes }, []];
  return heartbeat(
    {
      ...n,
      votes,
      role: "leader",
      next: new Array<number>(cfg.size).fill(n.log.length + 1),
      match: new Array<number>(cfg.size).fill(0),
    },
    cfg,
  );
}

function onAppendRequest(n: RaftNode, m: Of<"append-req">, cfg: Config): Step {
  const reply = (ok: boolean, index: number): Message => ({
    kind: "append-res",
    from: n.id,
    to: m.from,
    term: n.term,
    ok,
    index,
  });
  if (m.term < n.term) return [n, [reply(false, m.prevIndex)]];

  const f: RaftNode = { ...n, role: "follower", votes: [] };
  // §5.3: refuse entries that do not attach to a prefix we share with the leader.
  const attaches =
    m.prevIndex <= f.log.length && termAt(f.log, m.prevIndex) === m.prevTerm;
  if (!attaches && cfg.bug !== "skip-prev-check") return [f, [reply(false, m.prevIndex)]];

  // Truncate only on a real conflict: this may be a delayed duplicate of an
  // older request, and we may already have acknowledged what comes after it.
  const conflict = m.entries.findIndex((e, i) => termAt(f.log, m.prevIndex + 1 + i) !== e.term);
  let log = f.log;
  if (cfg.bug === "blind-truncate") {
    log = [...log.slice(0, m.prevIndex), ...m.entries];
  } else if (conflict >= 0) {
    log = [...log.slice(0, m.prevIndex + conflict), ...m.entries.slice(conflict)];
  }

  // Only what this request covers is known to match the leader's log.
  const matched = m.prevIndex + m.entries.length;
  const commit = Math.max(f.commit, Math.min(m.commit, matched, log.length));
  return [{ ...f, log, commit }, [reply(true, matched)]];
}

function onAppendResponse(n: RaftNode, m: Of<"append-res">, cfg: Config): Step {
  if (n.role !== "leader" || m.term !== n.term) return [n, []];

  if (!m.ok) {
    // Never back up past what the peer has already confirmed.
    const back = Math.max(n.match[m.from]! + 1, Math.min(n.next[m.from]!, m.index));
    const l = { ...n, next: n.next.with(m.from, back) };
    return [l, [appendTo(l, m.from)]];
  }

  const match = n.match.with(m.from, Math.max(n.match[m.from]!, m.index));
  const next = n.next.with(m.from, Math.max(n.next[m.from]!, m.index + 1));
  let commit = n.commit;
  for (let i = n.log.length; i > commit; i--) {
    const copies = 1 + match.filter((x, p) => p !== n.id && x >= i).length;
    // §5.4.2: a majority only commits entries from the leader's own term.
    const own = termAt(n.log, i) === n.term || cfg.bug === "commit-old-term";
    if (copies >= quorum(cfg) && own) {
      commit = i;
      break;
    }
  }
  return [{ ...n, match, next, commit }, []];
}
