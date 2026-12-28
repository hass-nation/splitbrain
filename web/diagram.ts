import type { Message } from "../src/raft.ts";
import { messageKey } from "../src/world.ts";
import type { Action, World } from "../src/world.ts";

const DX = 52;
const DY = 74;
const LEFT = 56;
const TOP = 40;

type Attrs = Record<string, string | number>;

function el(tag: string, attrs: Attrs, text?: string): SVGElement {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

const family = (m: Message) => (m.kind.startsWith("vote") ? "vote" : "append");

/** A space-time diagram: one lane per node, one column per move. */
export function drawDiagram(host: HTMLElement, worlds: readonly World[], actions: readonly Action[]): void {
  const last = worlds.at(-1)!;
  const size = last.cfg.size;
  const x = (move: number) => LEFT + move * DX;
  const y = (id: number) => TOP + id * DY;
  const width = Math.max(host.clientWidth - 1, x(actions.length) + 90);
  const height = TOP + (size - 1) * DY + 40;
  const svg = el("svg", { width, height });

  for (let c = 0; x(c) < width; c++) svg.append(el("line", { class: "grid", x1: x(c), x2: x(c), y1: 14, y2: height - 14 }));

  for (let id = 0; id < size; id++) {
    svg.append(el("text", { x: 16, y: y(id) + 5 }, `N${id + 1}`));
    worlds.forEach((w, i) => {
      const end = i === worlds.length - 1 ? x(i) + 60 : x(i + 1);
      svg.append(el("line", { class: `lane ${w.nodes[id]!.role}`, x1: x(i), x2: end, y1: y(id), y2: y(id) }));
    });
  }

  // Message objects keep their identity while in flight, so identity links the
  // move that sent one to the move that delivered it.
  const sentAt = new Map<Message, number>();
  const line = (m: Message, from: number, to: number, cls = "") =>
    svg.append(el("line", { class: `msg ${family(m)} ${cls}`, x1: x(from), y1: y(m.from), x2: x(to), y2: y(m.to) }));
  const marks: SVGElement[] = [];

  actions.forEach((a, i) => {
    const move = i + 1;
    const before = worlds[i]!;
    for (const m of worlds[move]!.net) if (!sentAt.has(m)) sentAt.set(m, move);

    if (a[0] === "D" || a[0] === "R") {
      const m = before.net.find((m) => messageKey(m) === a.slice(1))!;
      line(m, sentAt.get(m)!, move);
      marks.push(el("circle", { class: `stop ${family(m)}`, cx: x(move), cy: y(m.to), r: 5 }));
      return;
    }
    const id = Number(a[1]);
    if (a[0] === "C") {
      const [cx, cy] = [x(move), y(id)];
      marks.push(el("path", { class: "crash", d: `M${cx - 7} ${cy - 7}l14 14m0-14l-14 14` }));
      return;
    }
    const caption = { T: "timeout", P: `write ${worlds[move]!.nodes[id]!.log.at(-1)?.val}`, H: "heartbeat" }[a[0]!]!;
    marks.push(el("circle", { class: "stop", cx: x(move), cy: y(id), r: 7 }));
    marks.push(el("text", { x: x(move), y: y(id) - 14, "text-anchor": "middle" }, caption));
  });

  for (const m of last.net) {
    const from = sentAt.get(m)!;
    const dy = Math.sign(m.to - m.from) * 24;
    svg.append(el("line", { class: `msg ${family(m)} waiting`, x1: x(from), y1: y(m.from), x2: x(from) + 16, y2: y(m.from) + dy }));
  }
  svg.append(...marks);
  for (const id of last.violation?.nodes ?? []) {
    svg.append(el("circle", { class: "broken", cx: x(actions.length), cy: y(id), r: 15 }));
  }
  if (!actions.length) {
    svg.append(el("text", { class: "empty", x: LEFT + 24, y: TOP + DY / 2 + 5 }, "Time out a node to start an election."));
  }
  host.replaceChildren(svg);
  host.scrollLeft = host.scrollWidth;
}
