import { randomRun, shrink } from "../src/fuzz.ts";
import { levels } from "../src/levels.ts";
import type { Level } from "../src/levels.ts";
import type { Config, Message } from "../src/raft.ts";
import { createWorld, messageKey, step } from "../src/world.ts";
import type { Action, World } from "../src/world.ts";
import { drawDiagram } from "./diagram.ts";

const $ = (id: string) => document.getElementById(id)!;
const name = (id: number) => `N${id + 1}`;
const plural = (n: number, word: string) => `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;

let level: Level = levels[0]!;
let actions: Action[] = [];
let worlds: World[] = [];
let keepCopy = false;
/** Who produced the current schedule. Only your own moves count as a solve. */
let author: "you" | "machine" = "you";
let note = "";
/** Bumped to cancel whatever fuzzing or playback is under way. */
let job = 0;
let busy = false;

const cfg = (): Config => ({ size: level.size, bug: level.bug });

const best: Record<string, number> = (() => {
  try {
    return JSON.parse(localStorage.getItem("splitbrain") ?? "{}") ?? {};
  } catch {
    return {};
  }
})();

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

function load(next: Level, schedule: readonly Action[] = []): void {
  level = next;
  actions = [];
  worlds = [createWorld(cfg())];
  for (const a of schedule) push(a);
}

function push(a: Action): boolean {
  const w = step(worlds.at(-1)!, a);
  if (!w) return false;
  actions.push(a);
  worlds.push(w);
  return true;
}

function stop(): void {
  job++;
  busy = false;
}

function play(a: Action): void {
  stop();
  note = "";
  if (!push(a)) return;
  if (worlds.at(-1)!.violation && author === "you") {
    best[level.id] = Math.min(best[level.id] ?? Infinity, actions.length);
    try {
      localStorage.setItem("splitbrain", JSON.stringify(best));
    } catch {
      // Private browsing: progress just will not be remembered.
    }
  }
  render();
}

function reset(next: Level = level): void {
  stop();
  note = "";
  author = "you";
  load(next);
  render();
}

function undo(): void {
  stop();
  note = "";
  actions.pop();
  if (worlds.length > 1) worlds.pop();
  if (!actions.length) author = "you";
  render();
}

async function playback(schedule: readonly Action[]): Promise<void> {
  const mine = ++job;
  busy = true;
  author = "machine";
  load(level);
  const pause = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 350;
  for (const a of schedule) {
    push(a);
    render();
    await new Promise((r) => setTimeout(r, pause));
    if (mine !== job) return;
  }
  busy = false;
  render();
}

/** Random schedules, in slices short enough to keep the page responsive. */
async function fuzz(): Promise<void> {
  const mine = ++job;
  const limit = 100_000;
  busy = true;
  load(level);
  const seed = Math.floor(Math.random() * 2 ** 31);
  for (let runs = 0; runs < limit; ) {
    for (const until = performance.now() + 14; performance.now() < until && runs < limit; ) {
      const r = randomRun(cfg(), seed + runs++);
      if (!r.world.violation) continue;
      const small = shrink(cfg(), r.schedule);
      note = `The fuzzer broke it on random run ${runs.toLocaleString("en")}, in ${plural(r.schedule.length, "move")}, then shrank that to ${small.length}.`;
      return playback(small);
    }
    note = `Trying random schedules: ${runs.toLocaleString("en")} so far.`;
    render();
    await new Promise((r) => setTimeout(r));
    if (mine !== job) return;
  }
  busy = false;
  note = `${plural(limit, "random run")} and no contradiction.`;
  render();
}

function describe(m: Message): (Node | string)[] {
  const from = name(m.from);
  const b = (s: string) => h("b", {}, s);
  switch (m.kind) {
    case "vote-req":
      return [b("Vote for me?"), ` ${from}, term ${m.term}`];
    case "vote-res":
      return [b(m.granted ? "Yes, my vote" : "No vote"), ` ${from}, term ${m.term}`];
    case "append-req": {
      const what = m.entries.length ? `Store ${m.entries.map((e) => e.val).join(", ")}` : "Heartbeat";
      return [b(what), ` after index ${m.prevIndex}, committed ${m.commit}. ${from}, term ${m.term}`];
    }
    case "append-res":
      return [b(m.ok ? `Stored up to ${m.index}` : `Refused at ${m.index}`), ` ${from}, term ${m.term}`];
  }
}

function renderNode(w: World, id: number): HTMLElement {
  const n = w.nodes[id]!;
  const over = !!w.violation || busy;
  const act = (label: string, op: string, title: string) =>
    h("button", { onclick: () => play(op + id), disabled: over, title }, label);

  const log = n.log.length
    ? n.log.map((e, i) =>
        h("li", { className: i < n.commit ? "committed" : "", title: i < n.commit ? "Committed" : "Not committed here" }, e.val, h("small", {}, `term ${e.term}`)),
      )
    : [h("li", { className: "none" }, "Log is empty")];

  // Identical copies are interchangeable, so show each message once.
  const waiting = new Map(w.net.filter((m) => m.to === id).map((m) => [messageKey(m), m]));
  const inbox = [...waiting].map(([key, m]) =>
    h(
      "li",
      {},
      h(
        "button",
        { className: m.kind.startsWith("vote") ? "vote" : "append", disabled: over, onclick: () => play((keepCopy ? "R" : "D") + key) },
        ...describe(m),
      ),
    ),
  );

  return h(
    "article",
    { className: `node ${n.role} ${w.violation?.nodes.includes(id) ? "guilty" : ""}` },
    h("h3", {}, name(id), " ", h("span", {}, `${n.role}, term ${n.term}`)),
    h("ol", { className: "log" }, ...log),
    h(
      "div",
      { className: "acts" },
      ...(n.role === "leader"
        ? [act("Write", "P", "A client sends this leader a new value"), act("Heartbeat", "H", "Resend anything the others are missing")]
        : [act("Time out", "T", "Give up on the leader and start an election")]),
      act("Crash", "C", "Restart with only what was saved to disk"),
    ),
    h("h4", {}, "Waiting to be delivered"),
    h("ul", { className: "inbox" }, ...(inbox.length ? inbox : [h("li", { className: "none" }, "Nothing")])),
  );
}

function renderResult(w: World): void {
  if (!w.violation || busy) return $("result").replaceChildren();
  const par = level.solution.length;
  const n = actions.length;
  const score =
    !par ? "This was supposed to be impossible. Please open an issue with the link."
    : n < par ? `${plural(n, "move")}. That beats the best known break by ${par - n}. Please open an issue with the link.`
    : n === par ? `${plural(n, "move")}, ${level.proven ? "the fewest possible" : "matching the best known"}.`
    : `${plural(n, "move")}. It can be done in ${par}.`;
  $("result").replaceChildren(
    h("h2", {}, `${w.violation.rule} is broken`),
    h("p", {}, w.violation.detail),
    h("p", {}, score),
  );
}

function render(): void {
  // Rebuilding the page would drop keyboard focus, so put it back by position.
  const focusable = () => [...document.querySelectorAll<HTMLElement>("main button, main summary, main input")];
  const focused = focusable().indexOf(document.activeElement as HTMLElement);
  const hintOpen = $("brief").dataset.level === level.id && !!$("brief").querySelector("details")?.open;
  const w = worlds.at(-1)!;

  $("levels").replaceChildren(
    ...levels.map((l) => {
      const b = h("button", { onclick: () => reset(l), className: best[l.id] ? "done" : "" }, l.title);
      b.setAttribute("aria-current", String(l === level));
      return b;
    }),
  );

  const par = level.solution.length;
  const goal = par
    ? `Shortest ${level.proven ? "possible" : "known"} break: ${par} moves.${best[level.id] ? ` Your best: ${best[level.id]}.` : ""}`
    : "No break is known.";
  $("brief").dataset.level = level.id;
  $("brief").replaceChildren(
    h("p", {}, h("b", {}, "The sabotage: "), level.change),
    h("p", {}, goal),
    h("details", { open: hintOpen }, h("summary", {}, "Hint"), level.hint),
  );

  renderResult(w);
  drawDiagram($("diagram"), worlds, actions);

  const shrinkMine = () => {
    const small = shrink(cfg(), actions);
    note = small.length < actions.length ? `Shrunk from ${actions.length} moves to ${small.length}. Every move left is needed.` : "Every move in this schedule is needed.";
    void playback(small);
  };
  const share = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      note = "Link copied. It replays these exact moves.";
    } catch {
      note = "Could not reach the clipboard. The address bar has the same link.";
    }
    render();
  };
  const copy = h("input", { type: "checkbox", checked: keepCopy, onchange: () => (keepCopy = copy.checked) });
  $("tools").replaceChildren(
    h("button", { onclick: undo, disabled: !actions.length }, "Undo"),
    h("button", { onclick: () => reset(), disabled: !actions.length }, "Start over"),
    busy
      ? h("button", { onclick: () => (stop(), (note = ""), render()) }, "Stop")
      : h("button", { onclick: () => void fuzz() }, "Let the fuzzer try"),
    ...(w.violation && !busy ? [h("button", { onclick: shrinkMine }, "Shrink"), h("button", { onclick: () => void share() }, "Copy link")] : []),
    ...(par && !busy ? [h("button", { onclick: () => ((note = ""), void playback(level.solution)) }, "Show the answer")] : []),
    h("label", {}, copy, " Keep a copy when delivering"),
    h("span", { className: "status", role: "status" }, note || plural(actions.length, "move")),
  );

  $("nodes").replaceChildren(...w.nodes.map((n) => renderNode(w, n.id)));
  if (focused >= 0) focusable()[focused]?.focus({ preventScroll: true });
  history.replaceState(null, "", `#${level.id}${actions.length ? "/" + actions.join("_") : ""}`);
}

function fromHash(): void {
  stop();
  const [id, schedule] = location.hash.slice(1).split("/");
  author = schedule ? "machine" : "you";
  load(levels.find((l) => l.id === id) ?? levels[0]!, schedule?.split("_"));
  render();
}

addEventListener("hashchange", fromHash);
addEventListener("resize", () => drawDiagram($("diagram"), worlds, actions));
fromHash();
