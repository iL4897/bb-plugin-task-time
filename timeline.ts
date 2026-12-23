import type { Phase, Summary } from "./contract";
import { parsePhases, phaseOf } from "./phases";
import type { Record } from "./records";
import { addTokens, type Tokens } from "./tokens";
import type { Transcript } from "./transcripts";

export type Thread = { id: string; title: string; firstText: string; active: boolean; records: Record[];
  /** Tokens by turn, for agents without a transcript */
  usage: Map<string, Tokens>;
  transcripts: Transcript[];
};
type Span = { from: number; to: number };
type Work = Span & { model: string; effort: string; turn: string; ended: boolean };
type Request = Extract<Record, { kind: "request" }>;

const MIN_MS = 60_000;
const BAR_STEPS = 100;
const COORDINATION = "Coordination";
const THINKING = "Thinking and replies";
/** Kinds of work in a single thread. When several run at once, the earlier one here counts */
const KINDS = ["File edits", "Commands", "Other", "File reads", THINKING];
const ITEM_KINDS: { [item: string]: string | undefined } = {
  fileChange: "File edits",
  commandExecution: "Commands",
  fileRead: "File reads",
  toolCall: "Other", webSearch: "Other", webFetch: "Other",
};

const requests = (records: Record[]) => records.filter((r): r is Request => r.kind === "request");

/**
 * The messages that may have begun a task, oldest first: those that started a turn. A message sent while the agent was working
 * belongs to the task already under way. Threads only an agent has written to use the agent's messages.
 */
export function taskStarts(records: Record[], complete: boolean): Request[] {
  const starts: Request[] = [];
  // Read back only partly, the agent may have been working from before the first record
  let working = !complete;
  for (const record of records) {
    if (record.kind === "turn-start") working = true;
    else if (record.kind === "turn-end") working = false;
    else if (record.kind === "request" && record.by !== "system" && (!working || record.target === "thread-start" || record.target === "new-turn")) starts.push(record);
  }
  const byUser = starts.filter((r) => r.by === "user");
  return byUser.length || !complete ? byUser : starts;
}

export const isTurn = ({ kind }: Record) => kind === "turn-start" || kind === "turn-end";

/** Whether the thread was in the middle of a turn at `at` */
export function workingAt({ records, active }: Pick<Thread, "records" | "active">, at: number): boolean {
  const turn = records.filter((r) => r.at < at && isTurn(r)).at(-1);
  return turn?.kind === "turn-start" && (records.some((r) => r.at >= at && r.turn === turn.turn) || (active && !records.some((r) => r.at >= at && isTurn(r))));
}

/** The thread as it was at `end`, to look at a task that is over */
export function until(thread: Thread, end: number): Thread {
  const before = <T extends { at: number }>(calls: T[]) => calls.filter((call) => call.at < end);
  return {
    ...thread, records: thread.records.filter((r) => r.at < end), active: workingAt(thread, end),
    transcripts: thread.transcripts.map(({ calls, subagents }) => ({ calls: before(calls), subagents: subagents.map((one) => ({ ...one, calls: before(one.calls) })) })),
  };
}

function clip({ from, to }: Span, start: number, end: number): Span | null {
  const span = { from: Math.max(from, start), to: Math.min(to, end) };
  return span.to > span.from ? span : null;
}

/** Time from opening to closing records of the same id */
function pair(records: { id: string; at: number; open: boolean }[], end: number) {
  const opened = new Map<string, number>();
  const spans: (Span & { id: string })[] = [];
  for (const { id, at, open } of records) {
    const from = opened.get(id);
    if (open) { if (from === undefined) opened.set(id, at); }
    else if (from !== undefined) { spans.push({ id, from, to: at }); opened.delete(id); }
  }
  for (const [id, from] of opened) spans.push({ id, from, to: end });
  return spans;
}

function subtract(span: Span, holes: Span[]): Span[] {
  return holes.reduce<Span[]>((left, hole) => left.flatMap((s) =>
    [{ from: s.from, to: Math.min(s.to, hole.from) }, { from: Math.max(s.from, hole.to), to: s.to }].filter((p) => p.to > p.from)), [span]);
}

/** When a thread was working since `start`, without the time it waited for the user */
function workOf({ records, active }: Thread, start: number, now: number): Work[] {
  const turns = new Map<string, { from: number; seq: number; to?: number; last: number }>();
  for (const record of records) {
    if (!record.turn) continue;
    const turn = turns.get(record.turn) ?? { from: start, seq: record.seq, last: record.at };
    if (record.kind === "turn-start") Object.assign(turn, { from: record.at, seq: record.seq });
    if (record.kind === "turn-end") turn.to = record.at;
    turn.last = record.at;
    turns.set(record.turn, turn);
  }
  const waits = pair(records.flatMap((r) => (r.kind === "wait" ? [{ id: r.id, at: r.at, open: r.pending }] : [])), now);
  const asked = requests(records);
  const latest = [...turns.values()].at(-1);
  return [...turns].flatMap(([id, turn]) => {
    // Without an end the turn is still running, or was cut off at its last sign of life
    const span = clip({ from: turn.from, to: turn.to ?? (turn === latest && active ? now : turn.last) }, start, now);
    const { model = "", effort = "" } = asked.filter((r) => r.seq < turn.seq).at(-1) ?? asked[0] ?? {};
    return span ? subtract(span, waits).map((s) => ({ ...s, model, effort, turn: id, ended: turn.to !== undefined })) : [];
  });
}

/** Cuts time wherever the set of running spans changes */
function sweep<K>(spans: (Span & { key: K })[]): { ms: number; keys: K[] }[] {
  const edges = spans.flatMap(({ from, to, key }) => [{ at: from, key, by: 1 }, { at: to, key, by: -1 }]).sort((a, b) => a.at - b.at);
  const running = new Map<K, number>();
  const slices: { ms: number; keys: K[] }[] = [];
  edges.forEach(({ at, key, by }, i) => {
    const count = (running.get(key) ?? 0) + by;
    if (count) running.set(key, count); else running.delete(key);
    const ms = (edges[i + 1]?.at ?? at) - at;
    if (ms > 0 && running.size) slices.push({ ms, keys: [...running.keys()] });
  });
  return slices;
}

/** Equal steps in time order, each in the color of what ran longest in it */
function toBar(slices: { ms: number; keys: string[] }[], order: string[], total: number): Summary["bar"] {
  const steps = Array.from({ length: BAR_STEPS }, () => new Map<string, number>());
  const size = total / BAR_STEPS;
  let at = 0;
  for (const { ms, keys } of slices) {
    for (let i = Math.floor(at / size); i < BAR_STEPS && i * size < at + ms; i++) {
      const part = Math.min(at + ms, (i + 1) * size) - Math.max(at, i * size);
      for (const key of keys) steps[i].set(key, (steps[i].get(key) ?? 0) + part / keys.length);
    }
    at += ms;
  }
  const bar: Summary["bar"] = [];
  for (const step of steps) {
    const phase = order.indexOf([...step].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "");
    if (phase < 0) continue;
    const last = bar.at(-1);
    if (last?.phase === phase) last.size++; else bar.push({ phase, size: 1 });
  }
  return bar;
}

type Helper = { thread: Thread; work: Work[] };

/** Time and tokens of each model. Tokens are null when a finished turn has no count, rather than showing too few */
function modelsOf(helpers: Helper[], start: number): Phase["models"] {
  const models = new Map<string, Phase["models"][number]>();
  const entryOf = (name: string, effort: string) => {
    const key = `${name} ${effort}`;
    const entry = models.get(key) ?? { name, effort, ms: 0, tokens: addTokens([]) };
    models.set(key, entry);
    return entry;
  };
  for (const { thread, work } of helpers) {
    if (!work.length) continue;
    const calls = thread.transcripts.flatMap((t) => t.calls).filter((call) => call.at >= start);
    const turns = new Map(work.map((w) => [w.turn, w]));
    for (const { model, effort, from, to } of work) if (model) entryOf(model, effort).ms += to - from;
    if (thread.transcripts.length) {
      const inOrder = [...work].sort((a, b) => a.from - b.from);
      for (const { at, tokens } of calls) {
        const { model, effort } = inOrder.filter((w) => w.from <= at).at(-1) ?? inOrder[0];
        const entry = entryOf(model, effort);
        entry.tokens = entry.tokens && addTokens([entry.tokens, tokens]);
      }
    } else {
      for (const { model, effort, turn, ended } of turns.values()) {
        const entry = entryOf(model, effort);
        const tokens = thread.usage.get(turn);
        if (!tokens && !ended) continue; // still running, counted when it ends
        entry.tokens = entry.tokens && tokens ? addTokens([entry.tokens, tokens]) : null;
      }
    }
  }
  return [...models.values()].filter(({ name }) => name).sort((a, b) => b.ms - a.ms);
}

/** Subagents by the model and effort that ran. Without a transcript only the model the agent asked for is known */
function subagentsOf(threads: Thread[], start: number): Phase["subagents"] {
  const groups = new Map<string, Phase["subagents"][number]>();
  const add = (model: string | null, effort: string, tokens: Tokens | null) => {
    const key = `${model} ${effort} ${tokens === null}`;
    const group = groups.get(key) ?? { model, effort, count: 0, tokens: tokens && addTokens([]) };
    group.count++;
    group.tokens = group.tokens && addTokens([group.tokens, tokens]);
    groups.set(key, group);
  };
  for (const { records, transcripts } of threads) {
    const known = new Set<string>();
    for (const { ref, calls } of transcripts.flatMap((t) => t.subagents)) {
      const recent = calls.filter((call) => call.at >= start);
      if (!recent.length) continue;
      known.add(ref);
      add(recent[0].model, recent[0].effort, addTokens(recent.map((call) => call.tokens)));
    }
    for (const record of records) {
      if (record.kind === "item" && record.subagentModel !== undefined && record.at >= start && !known.has(record.ref ?? "")) add(record.subagentModel, "", null);
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

function totalOf(phases: Phase[]): Tokens | null {
  const parts = phases.flatMap(({ models, subagents }) => [...models, ...subagents].map(({ tokens }) => tokens));
  return parts.length && parts.every(Boolean) ? addTokens(parts) : null;
}

/** `root` is the thread on screen; `children` are all threads below it */
export function summarize(root: Thread, children: Thread[], start: number, now: number, options: { phases: string; roleTags: string; single: boolean }): Summary {
  const own = workOf(root, start, now);
  const helpers = children.map((thread) => ({ thread, work: workOf(thread, start, now) })).filter(({ work }) => work.length);
  const running = root.active || helpers.some(({ thread }) => thread.active);

  const nothing: Summary = { running, totalMs: 0, byThread: false, phases: [], tokens: null, bar: [] };

  if (!helpers.length) {
    if (!options.single) return nothing;
    const items = pair(root.records.flatMap((r) => (r.kind === "item" && ITEM_KINDS[r.item] ? [{ id: `${r.item} ${r.id}`, at: r.at, open: r.open }] : [])), now);
    const kinds = items.flatMap((item) => own.flatMap((work) => {
      const span = clip(item, work.from, work.to);
      return span ? [{ ...span, key: ITEM_KINDS[item.id.split(" ")[0]]! }] : [];
    }));
    const slices = sweep([...own.map((work) => ({ ...work, key: THINKING })), ...kinds])
      .map(({ ms, keys }) => ({ ms, keys: [KINDS.find((kind) => keys.includes(kind))!] }));
    const totalMs = slices.reduce((sum, { ms }) => sum + ms, 0);
    if (totalMs < MIN_MS) return nothing;
    const time = (name: string) => slices.reduce((sum, { ms, keys }) => (keys[0] === name ? sum + ms : sum), 0);
    const names = KINDS.filter((name) => time(name) >= 1000).sort((a, b) => time(b) - time(a));
    const phases = names.map((name) => ({ name, isTitle: false, color: name === "Other" ? -1 : KINDS.indexOf(name), ms: time(name), models: [] as Phase["models"], subagents: [] as Phase["subagents"], repeats: 0, isVerification: false }));
    // One thread did all of it, so the models belong to the whole; the first row carries them
    Object.assign(phases[0], { models: modelsOf([{ thread: root, work: own }], start), subagents: subagentsOf([root], start) });
    return { running, totalMs, byThread: false, phases, tokens: totalOf(phases), bar: toBar(slices, names, totalMs) };
  }

  const words = parsePhases(options.phases);
  const groups = new Map<string, { isTitle: boolean; helpers: Helper[]; from: number }>();
  for (const { thread, work } of helpers) {
    const { name, isTitle } = phaseOf(thread, words, options.roleTags);
    const group = groups.get(name) ?? { isTitle, helpers: [], from: Infinity };
    group.helpers.push({ thread, work });
    group.from = Math.min(group.from, ...work.map((w) => w.from));
    groups.set(name, group);
  }
  // The parent counts only while no child works; the rest of its time is spent waiting alongside them
  const slices = sweep([...own.map((work) => ({ ...work, key: COORDINATION })), ...[...groups].flatMap(([key, group]) => group.helpers.flatMap(({ work }) => work.map((w) => ({ ...w, key }))))])
    .map(({ ms, keys }) => ({ ms, keys: keys.length > 1 ? keys.filter((key) => key !== COORDINATION) : keys }));
  const totalMs = slices.reduce((sum, { ms }) => sum + ms, 0);
  if (totalMs < MIN_MS) return nothing;
  const time = (name: string) => slices.reduce((sum, { ms, keys }) => (keys.includes(name) ? sum + ms : sum), 0);
  const names = [...groups].sort(([, a], [, b]) => a.from - b.from).map(([name]) => name);
  // Known phases keep their color from task to task; the rest take the colors left over
  let next = words.length;
  const phases: Phase[] = names.map((name) => {
    const { isTitle, helpers: members } = groups.get(name)!;
    const threads = members.map(({ thread }) => thread);
    const known = words.findIndex((phase) => phase.name === name);
    const repeats = threads.reduce((sum, { records }) => sum + Math.max(0, requests(records).filter((r) => r.by !== "system" && r.at >= start).length - 1), 0);
    return { name, isTitle, color: known < 0 ? next++ : known, ms: time(name), models: modelsOf(members, start), subagents: subagentsOf(threads, start), repeats, isVerification: !!words[known]?.words.some((word) => /^verif/i.test(word)) };
  });
  if (time(COORDINATION)) {
    names.push(COORDINATION);
    phases.push({ name: COORDINATION, isTitle: false, color: -1, ms: time(COORDINATION), models: modelsOf([{ thread: root, work: own }], start), subagents: subagentsOf([root], start), repeats: 0, isVerification: false });
  }
  return { running, totalMs, byThread: true, phases, tokens: totalOf(phases), bar: toBar(slices, names, totalMs) };
}
