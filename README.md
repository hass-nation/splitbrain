# splitbrain

**You are the network. Break Raft in as few moves as possible.**

### [Play it in your browser](https://hass-nation.github.io/splitbrain/)

[![A timeline of 21 moves that makes a Raft cluster lose a committed write](docs/figure-8.jpg)](https://hass-nation.github.io/splitbrain/#commit-old-term)

Raft is the consensus algorithm behind etcd, Consul and CockroachDB. It promises that servers never contradict each other, whatever the network does. Each level removes one of the rules that promise rests on. You decide which messages arrive, in what order, and who crashes, until two servers disagree.

If you get stuck, a fuzzer in the page will find a failure, shrink it, and play it back.

## The levels

| Level | What was removed | Shortest break |
| --- | --- | --- |
| Half is enough | Quorums have to overlap | 6 moves, proven |
| Amnesia | Votes are saved before they are sent | 7 moves, proven |
| Old post | Votes only count in the term they were cast | 7 moves, proven |
| Anyone can lead | Voters refuse candidates with older logs | 9 moves, proven |
| Tidy up | Followers only delete entries that conflict | 9 moves, proven |
| No questions asked | New entries must attach to a matching one | 11 moves, best known |
| Figure 8 | Leaders only count copies of entries from their own term | 21 moves, best known |
| Raft, unmodified | Nothing | None found |

"Proven" means a model checker has covered every shorter schedule. Can you beat 21 on Figure 8? [Open an issue](https://github.com/hass-nation/splitbrain/issues) with your link.

## How it works

**Raft is a pure function.** [`src/raft.ts`](src/raft.ts) takes a node and a message and returns a new node and the messages it sends. It has no clocks, sockets or randomness.

**A run is a list of moves.** [`src/world.ts`](src/world.ts) applies them one at a time and checks the paper's safety properties after each. The same list always gives the same result, so a failure fits in a URL. Loss, delay and reordering come for free: a lost message is one that never gets delivered.

**The fuzzer varies its own habits.** [`src/fuzz.ts`](src/fuzz.ts) draws a different mix of crashes, duplicates and timeouts for each run, an idea called [swarm testing](https://users.cs.utah.edu/~regehr/papers/swarm12.pdf). It gets through roughly 800,000 moves a second on a laptop.

**Failures are shrunk.** Delta debugging deletes moves for as long as the failure survives, typically taking 40 moves down to about 10. This only works because messages are named by their content. If they were numbered, deleting one move would change what every later move referred to.

**A model checker referees.** [`src/explore.ts`](src/explore.ts) searches every schedule breadth-first, treating clusters that differ only in node names as the same. The first failure it meets is a shortest one.

### What the tools turned up

- Shrinking gets stuck. Its result has no removable move, but a different schedule may still be shorter: one run stopped at 13 moves on a level that needs 9. Shrinking many failures and keeping the best fixes most of this.
- Random testing is bad at Figure 8. It failed 19 times in 600,000 runs, and the best shrunk schedule was 22 moves. Working through the paper's figure gives 21.
- One planned level turned out to be impossible. Followers must not commit past the last entry a leader has confirmed, but these leaders always send everything after `prevIndex`, so skipping that check never does harm. It only matters once messages are capped in size.

## Limits

- Unmodified Raft survived 500,000 random runs each with 3 and 5 nodes, about 54 million moves. The model checker has also covered every 3-node schedule of up to 8 moves. That is evidence, not a proof.
- Only safety is checked. Nothing here tests that the cluster makes progress.
- Snapshots, membership changes and client sessions are left out.

## Run it

Needs Node 24 or newer. There are no runtime dependencies.

```sh
npm ci
npm run dev      # http://localhost:4173
npm test
npm run fuzz     # every level, 20,000 runs each
npm run prove -- skip-log-check 9 2000000   # level, max moves, max states
```

## Further reading

- [In Search of an Understandable Consensus Algorithm](https://raft.github.io/raft.pdf), Ongaro and Ousterhout. The rules are in Figure 2 and the properties in Figure 3.
- [Simplifying and Isolating Failure-Inducing Input](https://www.st.cs.uni-saarland.de/papers/tse2002/tse2002.pdf), Zeller and Hildebrandt.

MIT licensed.
