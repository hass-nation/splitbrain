import assert from "node:assert/strict";
import { test } from "node:test";
import { crash, createNode, receive } from "../src/raft.ts";
import type { Config, Entry, Message, RaftNode } from "../src/raft.ts";

const cfg: Config = { size: 3, bug: null };
const log = (...terms: number[]): Entry[] => terms.map((term, i) => ({ term, val: String(i) }));
const node = (over: Partial<RaftNode> = {}): RaftNode => ({ ...createNode(0, cfg), ...over });
const append = (over: object = {}): Message => ({
  kind: "append-req", from: 1, to: 0, term: 2, prevIndex: 0, prevTerm: 0, entries: [], commit: 0, ...over,
});
const terms = (n: RaftNode) => n.log.map((e) => e.term);

test("a node votes once per term, and repeats that vote if asked again", () => {
  const ask = (from: number): Message => ({ kind: "vote-req", from, to: 0, term: 1, lastIndex: 0, lastTerm: 0 });
  const [voted, first] = receive(node(), ask(1), cfg);
  const granted = (out: readonly Message[]) => out[0]!.kind === "vote-res" && out[0]!.granted;
  assert.equal(granted(first), true);
  assert.equal(granted(receive(voted, ask(2), cfg)[1]), false);
  assert.equal(granted(receive(voted, ask(1), cfg)[1]), true);
});

test("a higher last term beats a longer log", () => {
  const ask: Message = { kind: "vote-req", from: 1, to: 0, term: 5, lastIndex: 9, lastTerm: 1 };
  const [n] = receive(node({ term: 2, log: log(2) }), ask, cfg);
  assert.equal(n.votedFor, null);
  assert.equal(n.term, 5);
});

test("a conflicting suffix is replaced", () => {
  const [n] = receive(node({ log: log(1, 1, 1) }), append({ prevIndex: 1, prevTerm: 1, entries: log(2) }), cfg);
  assert.deepEqual(terms(n), [1, 2]);
});

test("a delayed request does not erase later entries", () => {
  const [n] = receive(node({ term: 2, log: log(2, 2) }), append({ entries: log(2) }), cfg);
  assert.deepEqual(terms(n), [2, 2]);
});

test("a gap is refused", () => {
  const [n, out] = receive(node(), append({ prevIndex: 1, prevTerm: 1, entries: log(2) }), cfg);
  assert.deepEqual(terms(n), []);
  assert.ok(out[0]!.kind === "append-res" && !out[0]!.ok);
});

test("a leader commits an old entry only along with one from its own term", () => {
  const leader = node({ role: "leader", term: 3, log: log(1, 3), next: [1, 1, 1] });
  const ack = (index: number): Message => ({ kind: "append-res", from: 1, to: 0, term: 3, ok: true, index });
  assert.equal(receive(leader, ack(1), cfg)[0].commit, 0);
  assert.equal(receive(leader, ack(2), cfg)[0].commit, 2);
});

test("a crash keeps the term, vote and log, and nothing else", () => {
  const n = crash(node({ role: "leader", term: 3, votedFor: 0, log: log(3), commit: 1 }), cfg);
  assert.deepEqual(n, node({ term: 3, votedFor: 0, log: log(3) }));
});
