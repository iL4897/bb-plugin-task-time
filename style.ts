/** Phase colors in the order of the "Phase words" setting; for a single thread, in the order of KINDS */
const THREADS = ["#378add", "#1d9e75", "#d85a30", "#ba7517", "#7f77dd", "#d4537e", "#639922", "#0f9bb0"];
const SINGLE = ["#378add", "#d85a30", "#878787", "#ba7517", "#7f77dd"];
export const colorOf = (index: number, byThread: boolean) => {
  const palette = byThread ? THREADS : SINGLE;
  return index < 0 ? "#878787" : palette[index % palette.length];
};

export const CSS = `
/* The same size and spacing as bb's "Active child threads" row. bb draws the border around it */
.tt { font-size: 12px; line-height: 16px; font-variant-numeric: tabular-nums; color: var(--muted-foreground); }
.tt-head { display: flex; align-items: center; gap: 8px; width: 100%; height: 33px; padding: 0 12px; border-radius: 7px; text-align: left; cursor: pointer; }
.tt-head:hover { color: var(--foreground); }
.tt-head:focus-visible { outline: 1px solid var(--ring); outline-offset: -1px; }
.tt-icon { flex: none; width: 14px; height: 14px; }
.tt-bar { display: flex; flex: 1; min-width: 32px; height: 6px; margin-inline: 4px; border-radius: 999px; overflow: hidden; }
.tt-chevron { flex: none; width: 14px; height: 14px; transition: rotate .15s; }
.tt-head[aria-expanded="true"] .tt-chevron { rotate: 180deg; }

/* One set of columns for all phases: color, who, model, time, input, output, cache */
.tt { container-type: inline-size; }
.tt-body {
  display: grid; grid-template-columns: 8px auto minmax(0, 1fr) repeat(4, auto); gap: 8px 12px;
  max-height: 40vh; padding: 4px 12px 10px; overflow-y: auto;
}
.tt-group, .tt-line { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; row-gap: 0; }
.tt-phase { grid-column: 1 / -1; display: grid; grid-template-columns: subgrid; align-items: center; white-space: nowrap; }
/* A thread title can be long, so it does not widen the columns */
.tt-titled { display: flex; gap: 12px; }
.tt-phase > i { flex: none; width: 8px; height: 8px; border-radius: 2px; }
.tt-name { overflow: hidden; text-overflow: ellipsis; color: var(--foreground); }
.tt-spent { grid-column: 3 / -1; display: flex; flex: none; gap: 12px; }
.tt-line { white-space: nowrap; }
.tt-who { grid-column: 2; }
.tt-model { grid-column: 3; overflow: hidden; text-overflow: ellipsis; }
.tt-time { grid-column: 4; }
.tt-input { grid-column: 5; }
.tt-output { grid-column: 6; }
.tt-cache { grid-column: 7; }
.tt-foot { padding-top: 8px; border-top: 1px solid var(--border-hairline, var(--border)); }
/* Too narrow for one line, as on a phone: tokens go below the model, still in columns */
@container (max-width: 560px) {
  .tt-body { grid-template-columns: 8px auto auto minmax(0, 1fr) auto; column-gap: 6px; }
  .tt-line + .tt-line { margin-top: 4px; }
  .tt-model { grid-column: 3 / 5; }
  .tt-time { grid-column: 5; }
  .tt-input { grid-area: 2 / 2; }
  .tt-output { grid-area: 2 / 3; }
  .tt-cache { grid-area: 2 / 4 / auto / 6; }
}
/* A finished task in the chat, in the same box that bb draws above the prompt box */
.tt-past {
  /* bb leaves this much room on the right; without it the box is as wide as the prompt box */
  --tt-inset: 13px; width: calc(100% + var(--tt-inset)); margin: 0 calc(-1 * var(--tt-inset)) 16px 0;
  border: 1px solid var(--border); border-radius: 8px; background: var(--surface-raised);
}
@media (pointer: coarse) and (max-width: 767.98px) { .tt-past { --tt-inset: 11px; } }
.tt-past .tt-body { max-height: none; }
@media (prefers-reduced-motion: reduce) { .tt-chevron { transition: none; } }
`;
