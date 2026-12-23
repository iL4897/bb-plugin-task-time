## What you get

- One line above the prompt box: a bar in time order, colored by phase, and how long the latest task took.
- Finished tasks keep their line in the chat, above the message that began the next one.
- Expand it for the time of each phase, with the models and effort that actually ran.
- Tokens per model: input, output, and cache with its hit rate. Subagents get their own line.
- With child threads, time is split by phase, such as Implementation and Verification, and shows how often work was sent back for another check. In a single thread it is split into commands, thinking and replies, file edits, file reads, searches and compaction.
- The child threads behind each phase with their times. Click one to open it.
- How long the work waited for your answer or approval.

## How it works

A task starts with your message and lasts until your next one. A message sent while the agent or a child thread is still working belongs to the same task. Time spent waiting for your answer or approval is shown separately and left out of the total, and work that overlaps counts once in the total.

Times come from what bb already records. For Claude Code, tokens come from its transcripts on this computer (`~/.claude/projects`). Those files contain your conversations; the plugin keeps only the model, effort, tokens, times and IDs, and sends nothing anywhere.

## What is supported

- **Time, phases, model and effort:** Claude Code, Codex and Antigravity. Other providers use the same bb records but are not tested.
- **Tokens for Claude Code on this computer:** older tasks too, while Claude Code keeps their transcript. Subagents are included.
- **Tokens for Codex, Antigravity, and Claude Code on another machine:** only for turns that ended while the plugin was installed, because bb keeps only the latest count of a thread. Subagents show no tokens there.
- **Costs** are not shown.

## Good to know

- Tasks under a minute are not shown.
- When part of a count is missing, it is left out rather than shown too low.
- Phase words are English by default. Names and words can be changed in the settings, also to your own language.
- It needs bb 0.52 or later. No other plugin, skill or custom instruction is needed.
