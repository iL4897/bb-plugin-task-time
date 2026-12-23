# Task Time

Shows how long the latest task took, which model did each part and how many tokens it used, in one line above the prompt box. Earlier tasks keep theirs in the chat. Built for **bb 0.52**.

- **Collapsed:** a bar in time order, colored by phase, and the total time.
- **Expanded:** the time of each phase, the models and effort that ran, how many times the work was sent back for another check, tokens, and the subagents that were started.
- **In the chat:** when you start the next task, the finished one leaves the same line above your new message. Only the display adds it, so the agent never reads it.
- **With child threads,** time is split by phase, such as Implementation and Verification. Coordination is the parent's own time while no child works.
- **In a single thread,** time is split by kind of work: commands, thinking and replies, file edits, file reads, searches, and compaction of the conversation.
- **Which threads:** click the number of threads next to a phase for their titles and times, longest first. Click a title to open that thread.
- **Waiting for you:** how long the work stood still until you answered a question or an approval.

![Time, models and tokens of each phase](screenshots/expanded.png)

![The threads behind a phase](screenshots/threads.png)

![A finished task in the chat](screenshots/in-the-chat.png)

## Install

Install it from the bb marketplace, or:

```
bb plugin install https://github.com/iL4897/bb-plugin-task-time
```

It works by itself. No other plugin, skill or custom instruction is needed.

## What works and what does not

| | Claude Code on this computer | Codex, Antigravity, and Claude Code on another machine | Other providers |
|---|---|---|---|
| Time, phases and the bar | Yes | Yes | Yes, from the same bb records. Not tested |
| Model and effort | Yes | Yes | As far as bb records them |
| Tokens and cache hit rate | Yes, also for older tasks while Claude Code keeps their transcript | Only for turns that ended while the plugin was installed | Only if the provider reports tokens to bb |
| Subagents | Count, model, effort and tokens | Count, and the model if bb recorded it. No tokens | Same as on the left |

- **Any way of working is fine.** Without child threads, time is split by kind of work. With them, the phase comes from the role tag, the title, or else the title itself is shown. Role tags are optional.
- **Phase words are English by default.** Add your own language in the settings.
- **Not shown:** tasks under a minute.
- **Costs are not shown,** only tokens.
- **If a child thread keeps working for a long time,** every message you send meanwhile counts as the same task, so there is one record at the end instead of several.
- **Limits:** up to 50 child threads per task and the last 200 threads below a thread are counted.
- The number of rechecks is how often a verification thread was given another message. It does not say whether a check failed.

## How time is counted

- A task starts with your message and lasts until your next one. A message sent while the agent or one of its child threads is working belongs to the same task.
- Time spent waiting for your answer or approval is left out of the total and the bar, and shown on its own line. Questions open at the same time count once.
- The time next to a thread is its own working time. Threads that ran side by side can add up to more than their phase.
- Compaction and searches have their own line only in a single thread. With child threads they are part of the phase.
- Work that overlaps counts once in the total. Phases that ran side by side each keep their own time, so together they can be longer than the total.
- Subagents are counted but add no time of their own, since they run inside their thread's time.
- Tasks under a minute are not shown.

## How tokens are counted

- **Input** is what was new or written to the cache, **Output** is what the model wrote, and **Cache** is what was read back from the cache.
- The hit rate is the share of everything the model read that came from the cache: cache / (cache + input).
- **Claude Code:** counted from its transcripts on this computer (`~/.claude/projects`), which also hold the model, effort and tokens of subagents. Transcripts contain your conversations; the plugin keeps only the model, effort, tokens, times and IDs, and sends nothing anywhere. The format is not documented, so if it changes, the display goes on without tokens.
- **Other agents, and Claude Code on another machine:** counted from bb's own record. bb keeps only the latest count of a thread, so tokens appear for turns that ended while the plugin was installed. Subagents show only what bb recorded.
- When part of a count is missing, it is left out rather than shown too low.

## How a phase is named

1. A role tag that opens the child thread's first message, such as `[role: review]`
2. A phase word in the thread title
3. The thread title itself

## Settings

| Setting | What it does |
|---|---|
| Phase words | Phases and the words that mark them, one per line: `Verification: verify, audit`. Add words in your own language here. Rechecks are counted for the phase that has the word `verify` |
| Role tag | The tag names to look for, separated by commas |
| Show for threads without child threads | Turn off to show it only when child threads did some of the work |

## Files

| File | Contents |
|---|---|
| `server.ts` | Reads thread events and defines the settings |
| `records.ts` | Picks what is needed from each event |
| `phases.ts` | Names a thread's phase |
| `timeline.ts` | The time calculation, and tokens by phase |
| `tokens.ts` | Token counts from bb |
| `queue.ts` | Keeps two windows from reading the same record at once |
| `transcripts.ts` | Tokens and subagents from Claude Code's transcripts |
| `contract.ts`, `changed.ts` | What the server and the display exchange |
| `app.tsx`, `style.ts` | The display and its colors |

After a change, run `bb plugin build` in this folder, then `bb plugin reload task-time`.

## License

MIT
