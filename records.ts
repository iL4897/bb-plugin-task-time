import { fromBb, type Tokens } from "./tokens";

/** The parts of bb's thread events that the time calculation needs */
export type Event = { seq: number; createdAt: number; type: string; scope?: unknown; data?: unknown };
/** session: the agent's own ID for the conversation */
export type Record = { seq: number; at: number; turn?: string; session?: string } & (
  | { kind: "request"; by: string; target: string; model: string; effort: string; text: string }
  | { kind: "turn-start" | "turn-end" }
  | { kind: "wait"; id: string; pending: boolean }
  | { kind: "item"; id: string; item: string; open: boolean; subagentModel?: string | null; ref?: string }
  | { kind: "usage"; last: Tokens; total: Tokens }
);

export const EVENT_TYPES = [
  "client/turn/requested", "turn/started", "turn/completed", "system/interaction/lifecycle", "item/started", "item/completed",
] as const;

// Events come from several agents and bb versions, so every field is optional here
type Loose = {
  providerThreadId?: string;
  tokenUsage?: { last?: Parameters<typeof fromBb>[0]; total?: Parameters<typeof fromBb>[0] };
  turnId?: string;
  initiator?: string;
  target?: { kind?: string };
  input?: { type?: string; text?: string }[];
  execution?: { model?: string; reasoningLevel?: string };
  interaction?: { id?: string; status?: string };
  item?: { id?: string; type?: string; childRef?: string; presentation?: { detail?: string } };
};

export function toRecord(event: Event): Record | null {
  const data = (event.data ?? {}) as Loose;
  const base = { seq: Number(event.seq), at: event.createdAt, turn: (event.scope as Loose | undefined)?.turnId, session: data.providerThreadId };
  switch (event.type) {
    case "client/turn/requested":
      return {
        ...base, turn: undefined, kind: "request",
        by: data.initiator ?? "user",
        target: data.target?.kind ?? "",
        model: data.execution?.model ?? "",
        effort: data.execution?.reasoningLevel ?? "",
        text: (Array.isArray(data.input) ? data.input.find((part) => part.type === "text")?.text ?? "" : "").slice(0, 200),
      };
    case "turn/started": return { ...base, kind: "turn-start" };
    case "turn/completed": return { ...base, kind: "turn-end" };
    case "system/interaction/lifecycle":
      return { ...base, kind: "wait", id: data.interaction?.id ?? "", pending: data.interaction?.status === "pending" };
    case "item/started":
    case "item/completed": {
      const { id = "", type = "", childRef, presentation } = data.item ?? {};
      const open = event.type === "item/started";
      // "general-purpose agent · model sonnet"
      const subagentModel = open && type === "delegation" ? /\bmodel ([^\s·]+)/.exec(presentation?.detail ?? "")?.[1] ?? null : undefined;
      return { ...base, kind: "item", id, item: type, open, subagentModel, ref: childRef };
    }
    case "thread/tokenUsage/updated":
      return data.tokenUsage ? { ...base, kind: "usage", last: fromBb(data.tokenUsage.last ?? {}), total: fromBb(data.tokenUsage.total ?? {}) } : null;
    default: return null;
  }
}
