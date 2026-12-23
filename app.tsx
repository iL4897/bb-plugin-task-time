import { type CSSProperties, useCallback, useEffect, useId, useState } from "react";
import { definePluginApp, type ExperimentalMessageMetadataProps, experimental_Icon as Icon, useBbNavigate, useComposer, useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import { CHANGED } from "./changed";
import type { contract, Phase, Summary } from "./contract";
import { colorOf, CSS } from "./style";

const REFRESH_MS = 5_000;
const EFFORTS: Record<string, string> = { xhigh: "Extra High" };
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** 42s, 6m 42s, 14m, 1h 5m */
function duration(ms: number) {
  const seconds = Math.round(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const parts = seconds < 600 ? [[minutes, "m"], [seconds % 60, "s"]] : [[Math.floor(minutes / 60), "h"], [minutes % 60, "m"]];
  return parts.filter(([value]) => value).map((part) => part.join("")).join(" ") || "0s";
}

/** 850, 4.5K, 122K, 1.3M */
function amount(tokens: number) {
  if (tokens >= 999_500) return `${(tokens / 1e6).toFixed(1)}M`;
  if (tokens >= 9_950) return `${Math.round(tokens / 1000)}K`;
  return tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}K` : `${tokens}`;
}

/** Every phrase has its own element so that translation plugins can match it */
function TokenCount({ tokens }: { tokens: Phase["models"][number]["tokens"] }) {
  if (!tokens || !(tokens.input + tokens.output + tokens.cache)) return null;
  const hit = Math.round((tokens.cache / (tokens.cache + tokens.input || 1)) * 100);
  return (
    <>
      <span className="tt-input">{`Input ${amount(tokens.input)}`}</span>
      <span className="tt-output">{`Output ${amount(tokens.output)}`}</span>
      <span className="tt-cache">{`Cache ${amount(tokens.cache)} (${hit}% hit)`}</span>
    </>
  );
}

function Model({ name, effort }: { name: string; effort: string }) {
  return <span className="tt-model"><span>{name}</span>{effort && <> <span>{EFFORTS[effort] ?? capitalize(effort)}</span></>}</span>;
}

/** A line for each model, then one for each kind of subagent. The columns line up across all phases */
function Detail({ phase: { models, subagents } }: { phase: Phase }) {
  return (
    <>
      {models.map(({ name, effort, ms, tokens }, i) => (
        <div key={`${name} ${effort}`} className="tt-line">
          {i === 0 && <span className="tt-who">Main agent</span>}
          <Model name={name} effort={effort} />
          {models.length > 1 && ms >= 1000 && <span className="tt-time">{duration(ms)}</span>}
          <TokenCount tokens={tokens} />
        </div>
      ))}
      {subagents.map(({ model, effort, count, tokens }) => (
        <div key={`${model} ${effort} ${!tokens}`} className="tt-line">
          <span className="tt-who">{count === 1 ? "1 subagent" : `${count} subagents`}</span>
          <Model name={model === null ? "Model not specified" : capitalize(model)} effort={effort} />
          <TokenCount tokens={tokens} />
        </div>
      ))}
    </>
  );
}

/** Opens a list next to it, like "More models" in bb's model picker. A thread in the list opens when clicked */
function Threads({ threads }: { threads: Phase["threads"] }) {
  const navigate = useBbNavigate();
  const id = `tt-${useId().replace(/\W/g, "")}`;
  return (
    <>
      <button type="button" className="tt-more" popoverTarget={id} style={{ anchorName: `--${id}` } as CSSProperties}>
        <span>{threads.length === 1 ? "1 thread" : `${threads.length} threads`}</span>
        <Icon name="ChevronRight" className="tt-chevron" aria-hidden="true" />
      </button>
      <div id={id} popover="auto" className="tt-list" style={{ positionAnchor: `--${id}` } as CSSProperties}>
        {threads.map((thread) => (
          <button key={thread.id} type="button" popoverTarget={id} popoverTargetAction="hide" onClick={() => navigate.toThread(thread.id)}>
            <span className="tt-title bb-thread-title" title={thread.title}>{thread.title}</span>
            <span>{duration(thread.ms)}</span>
          </button>
        ))}
      </div>
    </>
  );
}

function WorkTime({ summary: { totalMs, waitingMs, phases, bar, byThread, tokens }, past }: { summary: Summary; past?: boolean }) {
  const [open, setOpen] = useState(false);
  const waited = waitingMs >= 1000;
  const total = tokens && (byThread || phases[0].models.length + phases[0].subagents.length > 1);
  return (
    <div className={past ? "tt tt-past" : "tt"}>
      <button type="button" className="tt-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="Clock" className="tt-icon" aria-hidden="true" />
        <span>Work time</span>
        <span className="tt-bar" aria-hidden="true">
          {bar.map(({ phase, size }, i) => <span key={i} style={{ flex: size, background: colorOf(phases[phase].color, byThread) }} />)}
        </span>
        <span>{duration(totalMs)}</span>
        <Icon name="ChevronDown" className="tt-chevron" aria-hidden="true" />
      </button>
      {open && (
        <div className="tt-body">
          {phases.map((phase) => (
            <div key={phase.name} className="tt-group">
              <div className={phase.isTitle ? "tt-phase tt-titled" : "tt-phase"}>
                <i style={{ background: colorOf(phase.color, byThread) }} />
                {/* bb-thread-title marks a name that translation plugins leave alone */}
                <span className={phase.isTitle ? "tt-name bb-thread-title" : "tt-name"}>{phase.name}</span>
                <span className="tt-spent">
                  <span>{duration(phase.ms)}</span>
                  {phase.isVerification && phase.repeats > 0 && <span>{phase.repeats === 1 ? "Rechecked 1 time" : `Rechecked ${phase.repeats} times`}</span>}
                  {phase.threads.length > 0 && <Threads threads={phase.threads} />}
                </span>
              </div>
              {byThread && <Detail phase={phase} />}
            </div>
          ))}
          {!byThread && phases[0].models.length > 0 && <div className="tt-group tt-foot"><Detail phase={phases[0]} /></div>}
          {(total || waited) && (
            <div className={byThread || !phases[0].models.length ? "tt-group tt-foot" : "tt-group"}>
              {total && <div className="tt-line"><span className="tt-who">Total</span><TokenCount tokens={tokens} /></div>}
              {waited && <div className="tt-line"><span className="tt-who">Waiting for you</span><span className="tt-model"><span>{duration(waitingMs)}</span> <span>(not in the total)</span></span></div>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Banner() {
  const { scope } = useComposer();
  const rpc = useRpc<typeof contract>();
  const threadId = scope.kind === "thread" ? scope.threadId : null;
  const [loaded, setLoaded] = useState<{ threadId: string; summary: Summary | null }>();
  const summary = loaded && loaded.threadId === threadId ? loaded.summary : null;

  const load = useCallback(() => {
    if (threadId && !document.hidden) rpc.call("summary", { threadId }).then((next) => setLoaded({ threadId, summary: next }), () => {});
  }, [rpc, threadId]);
  useEffect(load, [load]);
  useRealtime(CHANGED, load);
  useEffect(() => {
    document.addEventListener("visibilitychange", load);
    return () => document.removeEventListener("visibilitychange", load);
  }, [load]);
  const running = summary?.running;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [running, load]);

  return summary && summary.phases.length > 0 && <WorkTime key={threadId} summary={summary} />;
}

/** What was shown before, so that scrolling back to a message does not make the chat jump */
const shown = new Map<string, Summary | null>();
const MAX_SHOWN = 500;

/** Above the message that began the next task, which is where the finished one ends */
function Past({ message }: ExperimentalMessageMetadataProps) {
  const rpc = useRpc<typeof contract>();
  const { threadId, messageSeq: seq } = message;
  const key = `${threadId} ${seq}`;
  const byUser = message.role === "user" && message.initiator === "user";
  const [, update] = useState({});
  useEffect(() => {
    if (!byUser) return;
    let current = true;
    rpc.call("past", { threadId, seq }).then((summary) => {
      shown.set(key, summary);
      if (shown.size > MAX_SHOWN) shown.delete(shown.keys().next().value!);
      if (current) update({});
    }, () => {});
    return () => { current = false; };
  }, [rpc, byUser, threadId, seq, key]);
  const summary = byUser ? shown.get(key) : null;
  return summary && summary.phases.length > 0 ? <WorkTime past summary={summary} /> : null;
}

export default definePluginApp((app) => {
  app.contentScripts.register({
    id: "style",
    mount() {
      const style = document.createElement("style");
      style.textContent = CSS;
      document.head.append(style);
      return () => style.remove();
    },
  });
  app.composer.customize({ id: "task-time", scopes: ["thread"], banners: [{ id: "task-time", component: Banner }] });
  app.slots.experimental_messageMetadata({ id: "past", component: Past });
});
