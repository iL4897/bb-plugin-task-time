/** Default of the "Phase words" setting. The first name on a line is shown; the words after it are looked for */
export const PHASES = `Implementation: implement, implementation, build, fix, refactor
Verification: verify, verification, validate, validation, audit
Review: review
Test: test, tests, testing, qa, check
Plan: plan, design, research, investigate, analyze, analysis`;
export const ROLE_TAGS = "role";

type PhaseWords = { name: string; words: string[] };
const list = (text: string) => text.split(",").map((word) => word.trim()).filter(Boolean);

export function parsePhases(setting: string): PhaseWords[] {
  return setting.split("\n").flatMap((line) => {
    const at = line.indexOf(":");
    const name = (at < 0 ? line : line.slice(0, at)).trim();
    return name ? [{ name, words: [name, ...list(at < 0 ? "" : line.slice(at + 1))] }] : [];
  });
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The phase whose word comes first. Latin words must stand alone ("fix" is not in "prefix") */
function findPhase(text: string, phases: PhaseWords[]) {
  let best: { name: string; at: number } | undefined;
  for (const { name, words } of phases) {
    for (const word of words) {
      const at = text.search(new RegExp(/^[a-z ]+$/i.test(word) ? `(?<![a-z])${escape(word)}(?![a-z])` : escape(word), "i"));
      if (at >= 0 && (!best || at < best.at)) best = { name, at };
    }
  }
  return best?.name;
}

/** Order: a "[role: …]" tag that opens the first message, a phase word in the title, the title itself */
export function phaseOf(thread: { title: string; firstText: string }, phases: PhaseWords[], roleTags: string) {
  const tags = list(roleTags).map(escape).join("|");
  const tag = tags && new RegExp(`^[\\s\\uFEFF]*\\[(?:${tags})\\s*[:：]\\s*([^\\]\\n]{1,40})\\]`, "i").exec(thread.firstText)?.[1].trim();
  const name = (tag && (findPhase(tag, phases) ?? tag)) || findPhase(thread.title, phases);
  return name ? { name, isTitle: false } : { name: thread.title, isTitle: true };
}
