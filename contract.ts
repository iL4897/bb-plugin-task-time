import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

const tokens = z.object({ input: z.number(), output: z.number(), cache: z.number() });
const phase = z.object({
  name: z.string(),
  /** The name is a thread title, not one of the plugin's own words */
  isTitle: z.boolean(),
  /** Index into the palette in style.ts. -1 is gray */
  color: z.number(),
  ms: z.number(),
  /** Models that actually ran, longest first */
  models: z.array(z.object({ name: z.string(), effort: z.string(), ms: z.number(), tokens: tokens.nullable() })),
  /** model: null when it is not known */
  subagents: z.array(z.object({ model: z.string().nullable(), effort: z.string(), count: z.number(), tokens: tokens.nullable() })),
  /** Times a thread was sent back to do the same phase again */
  repeats: z.number(),
  isVerification: z.boolean(),
  /** Child threads that did this phase, longest first. Empty when the thread on screen did it */
  threads: z.array(z.object({ id: z.string(), title: z.string(), ms: z.number() })),
});
const summary = z.object({
  running: z.boolean(),
  totalMs: z.number(),
  /** Time spent waiting for the user's answer or approval, which totalMs leaves out */
  waitingMs: z.number(),
  /** false: a single thread, split by kind of work */
  byThread: z.boolean(),
  /** Empty when there is nothing to show yet, such as work under a minute */
  phases: z.array(phase),
  /** All phases added up, subagents included. null when some of it is not known */
  tokens: tokens.nullable(),
  /** The bar in time order. phase: index into phases */
  bar: z.array(z.object({ phase: z.number(), size: z.number() })),
});
export type Summary = z.infer<typeof summary>;
export type Phase = z.infer<typeof phase>;

export const contract = defineRpcContract({
  /** Work time of the latest task in a thread. null when it has no task */
  summary: { input: z.object({ threadId: z.string().min(1) }), output: summary.nullable() },
  /** The task that was over when the message `seq` began the next one. null when there is none to show */
  past: { input: z.object({ threadId: z.string().min(1), seq: z.number() }), output: summary.nullable() },
});
