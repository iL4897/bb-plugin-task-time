import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { CHANGED } from "./changed";
import { contract, type Summary } from "./contract";
import { PHASES, ROLE_TAGS } from "./phases";
import { createQueue } from "./queue";
import { type Event, EVENT_TYPES, type Record, toRecord } from "./records";
import { isTurn, summarize, taskStarts, type Thread, until, workingAt } from "./timeline";
import { since, type Tokens } from "./tokens";
import { dropCopies, readTranscript } from "./transcripts";

const PAGE = 100;
/** Pages read back at most, so a huge thread cannot hold things up */
const MAX_PAGES = 100;
const MAX_CHILDREN = 50;
const MAX_LOGS = 100;
const MAX_TURNS = 200;
const MAX_PAST = 500;
/** Keeps the latest MAX_PAST answers */
function remember<T>(answers: Map<string, T>, key: string, answer: T) {
  answers.set(key, answer);
  if (answers.size > MAX_PAST) answers.delete(answers.keys().next().value!);
}
type SavedTurn = { turn: string; tokens: Tokens | null; total: Tokens };
const usageKey = (threadId: string) => `turns:${threadId}`;
/** `complete`: read back to the beginning of the thread */
type Log = { records: Record[]; first: number; last: number; complete: boolean; firstText?: string };

export default function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    phases: {
      type: "string", experimental_multiline: true, default: PHASES,
      label: "Phase words",
      description: "One phase per line, as \"Name: word, word\". Child threads are grouped by the first of these words in their role tag or title.",
    },
    roleTags: {
      type: "string", default: ROLE_TAGS,
      label: "Role tag",
      description: "A child thread whose first message opens with \"[role: …]\" is grouped by that role. Separate several tag names with commas.",
    },
    single: {
      type: "boolean", default: true,
      label: "Show for threads without child threads",
      description: "Splits the time by kind of work, such as commands and file edits.",
    },
  });

  // Threads only grow, so what was read stays and later calls read just the new events
  const logs = new Map<string, Log>();
  const models = new Map<string, Promise<Map<string, string>>>();
  const pending = new Map<string, Promise<Summary | null>>();
  /** Finished tasks no longer change, so each is worked out once */
  const finished = new Map<string, Summary | null>();
  /** Whether child threads were working when a message was sent. That does not change either */
  const joined = new Map<string, boolean>();
  const inOrder = createQueue();

  async function page(threadId: string, range: { afterSeq?: number; beforeSeq?: number }, order: "asc" | "desc") {
    const events = (await bb.sdk.threads.events.list({ threadId, types: EVENT_TYPES, order, limit: PAGE, ...range })) as Event[];
    return { events, records: events.flatMap((event) => toRecord(event) ?? []) };
  }
  /** Reads what is new, then back until `enough` */
  const read = (threadId: string, enough: (log: Log) => boolean) => inOrder(threadId, () => readLog(threadId, enough));
  async function readLog(threadId: string, enough: (log: Log) => boolean): Promise<Log> {
    const log = logs.get(threadId) ?? { records: [], first: Infinity, last: -1, complete: false };
    logs.delete(threadId);
    logs.set(threadId, log); // most recently used last
    if (logs.size > MAX_LOGS) logs.delete(logs.keys().next().value!);
    while (log.last >= 0) {
      const { events, records } = await page(threadId, { afterSeq: log.last }, "asc");
      if (events.length) log.last = Number(events.at(-1)!.seq);
      log.records.push(...records);
      if (events.length < PAGE) break;
    }
    for (let i = 0; i < MAX_PAGES && !log.complete && !enough(log); i++) {
      const { events, records } = await page(threadId, Number.isFinite(log.first) ? { beforeSeq: log.first } : {}, "desc");
      if (events.length) {
        log.first = Number(events.at(-1)!.seq);
        log.last = Math.max(log.last, Number(events[0].seq));
      }
      log.records.unshift(...records.reverse());
      log.complete = events.length < PAGE;
    }
    return log;
  }

  /**
   * bb keeps only the latest token count of a thread, so each turn's share is worked out and saved while it is there.
   * For Claude Code this is used only without a transcript, as with a thread on another machine.
   */
  const usageOf = (threadId: string, providerId: string) => inOrder(usageKey(threadId), () => readUsage(threadId, providerId));
  async function readUsage(threadId: string, providerId: string): Promise<Map<string, Tokens>> {
    const list = (types: ["turn/started"] | ["thread/tokenUsage/updated"], limit: number) =>
      bb.sdk.threads.events.list({ threadId, types, order: "desc", limit }) as Promise<Event[]>;
    const [saved = [], [event], turns] = await Promise.all([
      bb.storage.kv.get<SavedTurn[]>(usageKey(threadId)),
      list(["thread/tokenUsage/updated"], 1),
      list(["turn/started"], 20),
    ]);
    const record = event && toRecord(event);
    if (record?.kind === "usage" && record.turn) {
      const { turn, last, total } = record;
      const earlier = saved.filter((one) => one.turn !== turn);
      const ids = turns.map((one) => toRecord(one)?.turn);
      const at = ids.indexOf(turn);
      const before = earlier.at(-1);
      // Codex gives the last reply here, the others the whole turn
      const single = providerId === "codex" ? null : last;
      const tokens = at < 0 ? single
        : at === ids.length - 1 && turns.length < 20 ? total
        : before && before.turn === ids[at + 1] ? since(total, before.total)
        : single;
      const known = saved.find((one) => one.turn === turn);
      if (!known || known.total.output !== total.output || known.total.cache !== total.cache) {
        saved.splice(0, saved.length, ...[...earlier, { turn, tokens, total }].slice(-MAX_TURNS));
        await bb.storage.kv.set(usageKey(threadId), saved);
      }
    }
    return new Map(saved.flatMap(({ turn, tokens }) => (tokens ? [[turn, tokens]] : [])));
  }

  function modelNames(providerId: string) {
    const known = models.get(providerId) ?? bb.sdk.providers.models({ providerId }).then(
      ({ models: found }) => new Map(found.map((m) => [m.model, m.displayName])),
      () => { models.delete(providerId); return new Map<string, string>(); },
    );
    models.set(providerId, known);
    return known;
  }

  async function firstText(threadId: string, log: Log) {
    if (log.firstText === undefined) {
      const [event] = (await bb.sdk.threads.events.list({ threadId, types: ["client/turn/requested"], order: "asc", limit: 1 })) as Event[];
      const record = event && toRecord(event);
      log.firstText = record?.kind === "request" ? record.text : "";
    }
    return log.firstText;
  }

  type Info = Awaited<ReturnType<typeof bb.sdk.threads.list>>[number];
  const families = new Map<string, Promise<Info[]>>();
  /** All threads below this one. Opening a long chat asks for many tasks at once, and they share one answer */
  function childrenOf(threadId: string) {
    const load = async () => {
      const { threads } = await bb.sdk.threads.experimental_listDescendants({ threadIds: [threadId], includeArchived: true });
      const ids = threads.flatMap((t) => t.descendantIds).slice(-200);
      return ids.length ? bb.sdk.threads.list({ threadIds: ids, limit: 200, includeHidden: true }) : [];
    };
    const current = families.get(threadId) ?? load().finally(() => families.delete(threadId));
    families.set(threadId, current);
    return current;
  }

  /** While child threads work the task is still under way, even if the parent is only waiting for them */
  async function childWorkingAt(children: Info[], at: number) {
    const near = children.filter((t) => t.createdAt < at && (t.status === "active" || t.updatedAt >= at));
    const working = await Promise.all(near.map(async (t) => {
      const { records } = await read(t.id, (log) => log.records.some((r) => r.at < at && isTurn(r)));
      return workingAt({ records, active: t.status === "active" }, at);
    }));
    return working.includes(true);
  }

  /** Whether the message began a task of its own, rather than joining the one under way */
  async function began(threadId: string, children: Info[], { seq, at }: { seq: number; at: number }) {
    const key = `${threadId} ${seq}`;
    const known = joined.get(key) ?? (await childWorkingAt(children, at));
    remember(joined, key, known);
    return !known;
  }

  /** The last message before `seq` that began a task */
  async function startBefore(threadId: string, children: Info[], seq: number) {
    let earliest: ReturnType<typeof taskStarts>[number] | undefined;
    for (;;) {
      const before = earliest?.seq ?? seq;
      const log = await read(threadId, ({ records, complete }) => taskStarts(records, complete).some((r) => r.seq < before));
      const start = taskStarts(log.records, log.complete).filter((r) => r.seq < before).at(-1);
      if (!start) return earliest;
      if (await began(threadId, children, start)) return start;
      earliest = start;
    }
  }

  async function latest(threadId: string): Promise<Summary | null> {
    const children = await childrenOf(threadId);
    const start = await startBefore(threadId, children, Infinity);
    return start ? summary(threadId, children, start.at) : null;
  }

  /** The task before the one that the message `seq` began. null when that message began none */
  async function past(threadId: string, seq: number): Promise<Summary | null> {
    const key = `${threadId} ${seq}`;
    const known = finished.get(key);
    if (known !== undefined) return known;
    const children = await childrenOf(threadId);
    const before = await startBefore(threadId, children, seq);
    const log = await read(threadId, () => true);
    const next = taskStarts(log.records, log.complete).find((r) => r.seq === seq);
    const result = before && next && (await began(threadId, children, next)) ? await summary(threadId, children, before.at, next.at) : null;
    // A message that was only just sent may not be in the record yet
    if (next || seq <= log.last) remember(finished, key, result);
    return result;
  }

  /** Without `end` the task is the latest one, up to now */
  async function summary(threadId: string, found: Info[], start: number, end?: number): Promise<Summary> {
    const [root, options, log] = await Promise.all([bb.sdk.threads.get({ threadId }), settings.get(), read(threadId, () => true)]);
    const recent = found.filter((t) => (t.status === "active" || t.updatedAt >= start) && t.createdAt < (end ?? Infinity)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CHILDREN);
    const toThread = async (t: Info | typeof root, records: Record[], text: string): Promise<Thread> => {
      const sessions = t.providerId === "claude-code" ? [...new Set(records.flatMap((r) => (r.session && r.at >= start ? [r.session] : [])))] : [];
      const transcripts = (await Promise.all(sessions.map(readTranscript))).flatMap((one) => one ?? []);
      const usage = transcripts.length ? new Map<string, Tokens>() : await usageOf(t.id, t.providerId);
      return {
        id: t.id, title: t.title ?? t.titleFallback ?? t.id, firstText: text, active: t.status === "active", records,
        usage, transcripts,
      };
    };
    const children = await Promise.all(recent.map(async (t) => {
      // One request from before the task tells which turn and model were already running
      const child = await read(t.id, ({ records }) => records.some((r) => r.kind === "request" && r.at < start));
      return toThread(t, child.records, await firstText(t.id, child));
    }));

    const top = await toThread(root, log.records, "");
    dropCopies([top, ...children].flatMap((t) => t.transcripts));
    const result = end === undefined
      ? summarize(top, children, start, Date.now(), options)
      : summarize(until(top, end), children.map((child) => until(child, end)), start, end, options);
    const names = await Promise.all([...new Set([root, ...recent].map((t) => t.providerId))].map(modelNames));
    const nameOf = (model: string) => names.map((map) => map.get(model)).find(Boolean) ?? model;
    for (const phase of result.phases) {
      for (const model of phase.models) model.name = nameOf(model.name);
      for (const agent of phase.subagents) agent.model = agent.model && nameOf(agent.model);
    }
    return result;
  }

  const changed = () => bb.realtime.publish(CHANGED, null);
  bb.events.on("thread.active", changed);
  const ended = async ({ thread }: { thread: { id: string; providerId: string } }) => {
    await usageOf(thread.id, thread.providerId).catch((error) => bb.log.warn(`could not save the token count of ${thread.id}: ${error}`));
    changed();
  };
  bb.events.on("thread.idle", ended);
  bb.events.on("thread.failed", ended);
  bb.events.on("thread.deleted", async ({ thread }) => {
    logs.delete(thread.id);
    await bb.storage.kv.delete(usageKey(thread.id));
  });
  settings.onChange(() => {
    finished.clear();
    changed();
  });

  // Windows showing the same thread share one calculation
  function once(key: string, run: () => Promise<Summary | null>) {
    const current = pending.get(key) ?? run().finally(() => pending.delete(key));
    pending.set(key, current);
    return current;
  }

  bb.rpc.register(contract, {
    summary: ({ threadId }) => once(threadId, () => latest(threadId)),
    past: ({ threadId, seq }) => once(`${threadId} ${seq}`, () => past(threadId, seq)),
  });
}
