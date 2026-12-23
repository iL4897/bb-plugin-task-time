import { type Dirent } from "node:fs";
import { open, readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createQueue } from "./queue";
import type { Tokens } from "./tokens";

/**
 * Claude Code keeps a transcript of every session on this computer. It holds what bb does not record: the tokens of
 * each reply, and the model, effort and tokens of subagents. Only those fields, times and IDs are kept from it.
 * The format is not documented, so anything unexpected is skipped and the display goes without it.
 */
export type Call = { id: string; at: number; model: string; effort: string; tokens: Tokens };
/** ref: the ID bb gives the same subagent */
export type Subagent = { ref: string; calls: Call[] };
export type Transcript = { calls: Call[]; subagents: Subagent[] };

type File = { offset: number; rest: Buffer; calls: Map<string, Call> };
const ROOT = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
const CHUNK = 1 << 20;
const MAX_FILES = 400;
/** How long a session without a transcript is left alone, such as one on another machine */
const RETRY_MS = 30_000;

const files = new Map<string, File>();
const refs = new Map<string, string>();
const folders = new Map<string, string>();
const missing = new Map<string, number>();
const inOrder = createQueue();

type Line = {
  type?: string; timestamp?: string; effort?: string;
  message?: { id?: string; model?: string; usage?: { input_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number; output_tokens?: number } };
};

function readLine(text: string, calls: Map<string, Call>) {
  if (!text.includes('"usage"')) return;
  let line: Line;
  try { line = JSON.parse(text) as Line; } catch { return; }
  const { id, model, usage } = line.message ?? {};
  const at = Date.parse(line.timestamp ?? "");
  if (line.type !== "assistant" || !id || !model || !usage || Number.isNaN(at) || model.startsWith("<")) return;
  // A reply is written in several lines with the same ID; the last one has the final count
  calls.set(id, {
    id, at, model, effort: line.effort ?? "",
    tokens: {
      input: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
      output: usage.output_tokens ?? 0,
      cache: usage.cache_read_input_tokens ?? 0,
    },
  });
}

/** Transcripts only grow, so each call reads just what was added */
const readCalls = (path: string) => inOrder(path, () => readNew(path));
async function readNew(path: string): Promise<Call[]> {
  const { size } = await stat(path);
  let file = files.get(path);
  if (!file || size < file.offset) file = { offset: 0, rest: Buffer.alloc(0), calls: new Map() };
  files.delete(path);
  files.set(path, file); // most recently used last
  if (files.size > MAX_FILES) files.delete(files.keys().next().value!);
  if (size > file.offset) {
    const handle = await open(path);
    try {
      while (file.offset < size) {
        const chunk = Buffer.alloc(Math.min(CHUNK, size - file.offset));
        const { bytesRead } = await handle.read(chunk, 0, chunk.length, file.offset);
        if (!bytesRead) break;
        file.offset += bytesRead;
        const data = Buffer.concat([file.rest, chunk.subarray(0, bytesRead)]);
        const end = data.lastIndexOf(10) + 1;
        file.rest = Buffer.from(data.subarray(end));
        if (end) for (const text of data.toString("utf8", 0, end).split("\n")) readLine(text, file.calls);
      }
    } finally {
      await handle.close();
    }
  }
  return [...file.calls.values()];
}

async function findFolder(session: string) {
  const known = folders.get(session);
  if (known) return known;
  if (Date.now() - (missing.get(session) ?? 0) < RETRY_MS) return null;
  for (const name of await readdir(ROOT)) {
    const folder = join(ROOT, name);
    if (await stat(join(folder, `${session}.jsonl`)).catch(() => null)) {
      folders.set(session, folder);
      missing.delete(session);
      return folder;
    }
  }
  missing.set(session, Date.now());
  return null;
}

async function refOf(path: string) {
  const known = refs.get(path);
  if (known !== undefined) return known;
  try {
    const { toolUseId } = JSON.parse(await readFile(path.replace(/\.jsonl$/, ".meta.json"), "utf8")) as { toolUseId?: string };
    refs.set(path, toolUseId ?? "");
    return toolUseId ?? "";
  } catch {
    return "";
  }
}

/** null when this computer has no transcript of the session, or none that can be read */
export async function readTranscript(session: string): Promise<Transcript | null> {
  if (!/^[\w-]+$/.test(session)) return null;
  try {
    const folder = await findFolder(session);
    if (!folder) return null;
    const entries: Dirent[] = await readdir(join(folder, session, "subagents"), { recursive: true, withFileTypes: true }).catch(() => []);
    const paths = entries.filter((e) => e.isFile() && /^agent-.*\.jsonl$/.test(e.name)).map((e) => join(e.parentPath, e.name));
    const [calls, subagents] = await Promise.all([
      readCalls(join(folder, `${session}.jsonl`)),
      Promise.all(paths.map(async (path) => ({ ref: await refOf(path), calls: await readCalls(path) }))),
    ]);
    return calls.length ? { calls, subagents } : null;
  } catch {
    return null;
  }
}

/** A forked or resumed session starts with a copy of the old replies. Each reply counts once, where it came first */
export function dropCopies(transcripts: Transcript[]) {
  const seen = new Set<string>();
  const fresh = (calls: Call[]) => calls.filter(({ id }) => !seen.has(id) && seen.add(id));
  for (const transcript of transcripts) {
    transcript.calls = fresh(transcript.calls);
    for (const subagent of transcript.subagents) subagent.calls = fresh(subagent.calls);
  }
}
