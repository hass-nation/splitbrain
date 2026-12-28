import type { Bug } from "./raft.ts";
import type { Action } from "./world.ts";

export interface Level {
  readonly id: string;
  readonly title: string;
  readonly bug: Bug | null;
  readonly size: number;
  /** What was changed in the implementation. */
  readonly change: string;
  readonly hint: string;
  /** Shortest known break. Empty for the unmodified algorithm. */
  readonly solution: readonly Action[];
  /** True if the model checker has ruled out anything shorter. */
  readonly proven: boolean;
}

const moves = (s: string): Action[] => s.split(" ");

export const levels: readonly Level[] = [
  {
    id: "even-quorum",
    title: "Half is enough",
    bug: "even-quorum",
    size: 4,
    change: "A quorum is half the cluster, rounded up. With four nodes, two votes win an election.",
    hint: "Two halves of a four-node cluster need not overlap. Start two elections in the same term.",
    solution: moves("T0 T1 Dq02.1.0.0 Dq13.1.0.0 Dv20.1.y Dv31.1.y"),
    proven: true,
  },
  {
    id: "forget-vote",
    title: "Amnesia",
    bug: "forget-vote",
    size: 3,
    change: "Nodes do not save their vote to disk before answering, so a crash erases it.",
    hint: "One voter can elect two leaders if it crashes between the two requests.",
    solution: moves("T0 T1 Dq02.1.0.0 C2 Dq12.1.0.0 Dv20.1.y Dv21.1.y"),
    proven: true,
  },
  {
    id: "stale-votes",
    title: "Old post",
    bug: "stale-votes",
    size: 3,
    change: "Candidates count every vote that arrives, without checking which term it was cast in.",
    hint: "Hold on to a vote until its candidate is standing again in a later term.",
    solution: moves("T0 T0 Dq01.1.0.0 T1 Dv10.1.y Dq12.2.0.0 Dv21.2.y"),
    proven: true,
  },
  {
    id: "skip-log-check",
    title: "Anyone can lead",
    bug: "skip-log-check",
    size: 3,
    change: "Voters no longer refuse candidates whose log is behind their own.",
    hint: "Commit an entry on two nodes, then elect the third.",
    solution: moves("T1 Dq10.1.0.0 Dv01.1.y P1 Da12.1.0.0.1.0 Dk21.1.y.1 T0 Rq02.2.0.0 Dv20.2.y"),
    proven: true,
  },
  {
    id: "blind-truncate",
    title: "Tidy up",
    bug: "blind-truncate",
    size: 3,
    change: "Followers always cut their log to match the latest request, even if nothing conflicts.",
    hint: "An old, delayed request can erase an entry the follower has already confirmed.",
    solution: moves("T2 Dq21.1.0.0 Dv12.1.y P2 Da21.1.0.0.1.0 Rk12.1.y.1 P2 Da21.1.1.1.1.1 Da21.1.0.0..0"),
    proven: true,
  },
  {
    id: "skip-prev-check",
    title: "No questions asked",
    bug: "skip-prev-check",
    size: 3,
    change: "Followers accept entries without checking that the entry before them matches.",
    hint: "Give one node an entry nobody else has, then let a new leader append on top of it.",
    solution: moves("T0 Dq01.1.0.0 Dv10.1.y P0 Da01.1.0.0.1.0 T1 Dq12.2.1.1 Dv21.2.y P1 P1 Da12.2.1.1.2-2.0"),
    proven: false,
  },
  {
    id: "commit-old-term",
    title: "Figure 8",
    bug: "commit-old-term",
    size: 3,
    change: "Leaders commit any entry stored on a majority, including entries from earlier terms.",
    hint: "This is Figure 8 of the Raft paper. Being on a majority does not make an old entry safe: a leader with a newer last entry can still overwrite it.",
    solution: moves(
      "T0 Dq02.1.0.0 Dv20.1.y P0 T1 T1 Dq12.2.0.0 Dv21.2.y P1 Dq10.2.0.0 T0 Dq02.3.1.1 Dv20.3.y Da02.3.1.1..0 Dk20.3.n.1 Da02.3.0.0.1.0 Dk20.3.y.1 Dq01.3.1.1 T1 Dq12.4.1.2 Dv21.4.y",
    ),
    proven: false,
  },
  {
    id: "correct",
    title: "Raft, unmodified",
    bug: null,
    size: 3,
    change: "Nothing. This is Raft as published.",
    hint: "There should be no way to break this one. If you find one, please open an issue.",
    solution: [],
    proven: false,
  },
];
