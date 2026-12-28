// Hard deterministic rules. These run before any Decider and their verdicts are final;
// the Decider only ever sees the cases these leave open.

export type Phase = "IDLE" | "DESIGN" | "BUILD" | "CHECKPOINT" | "PROPOSE" | "REFINE" | "VIBE" | "PLAN";
export type Effort = "trivial" | "standard" | "complex";

export const WRITE_TOOLS = new Set(["edit", "write"]);

// Same file touched this many times since the last checkpoint means the agent is flailing, not iterating.
export const THRASH_LIMIT = 4;

const DESTRUCTIVE = [
  /\brm\s+(-\w*[rf]\w*|--recursive|--force)/i,
  /\bsudo\b/i,
  /\bfind\b.*\s(-delete|-exec(dir)?\s+rm)\b/i,
  /\b(drop|truncate)\s+(table|database)\b/i,
  /\bdd\b.*\bof=/i,
  /\bmkfs\b/i,
  /\b(chmod|chown)\b.*\b[0-7]*777\b/i,
];

// Anything that can mutate the filesystem or the world. DESIGN and CHECKPOINT are read-only phases.
const MUTATING = [
  /\b(rm|rmdir|mv|cp|mkdir|touch|ln|tee|truncate|shred|chmod|chown)\b/i,
  /(^|[^>])>(?!&[0-9-])(?!>&[0-9-])(?!\s*\/dev\/null)/,
  /\bsed\s+(-\w*i|--in-place)/i,
  // diff, log and show write to a file with --output, same as a redirect.
  /\bgit\b.*\s--output\b/,
  /\bperl\s+(-\w+\s+)*-\w*i/,
  /\b(npm|pnpm|yarn|bun)\s+(install|add|remove|uninstall|update|ci|publish|link)\b/i,
  /\bpip3?\s+(install|uninstall)\b/i,
];

// Git is allowlisted rather than pattern-matched: an unlisted subcommand fails closed, to a confirm.
const GIT_READ_ONLY = new Set(["status", "diff", "log", "show", "blame", "grep", "ls-files", "rev-parse", "rev-list", "merge-base", "cat-file", "check-ignore", "merge-tree"]);

// Subcommands that are safe only with certain argument forms. The predicate tests the args tail.
const GIT_CONDITIONAL: Record<string, RegExp | ((args: string) => boolean)> = {
  stash: /^(list|show|branch)\b/,
  remote: /^$|^(-v\b|--verbose\b|show\b)/,
  tag: /^$|^(-l\b|--list\b|-n\b|--sort\b|--format\b|--column\b)/,
  branch: (args) => {
    if (args === "") return true;
    const first = args.split(/\s+/)[0];
    return /^-[^dDmMc]|^--(?!delete|edit-description)/.test(first);
  },
  config: (args) => {
    if (args === "") return true;
    if (/^(-l\b|--list\b|--get\b)/.test(args)) return true;
    return /^[^\s-]\S*$/.test(args);
  },
};

// git, its global options (-C and -c take a value), then the subcommand and its args.
const GIT_CALL = /\bgit(?:\s+(?:-[Cc]\s+\S+|--?[\w-]+(?:=\S+)?))*\s+(\w[\w-]*)((?:[^;&|`\n])*)/g;

function hasUnlistedGit(command: string): boolean {
  for (const [, subcommand, rawTail] of command.matchAll(GIT_CALL)) {
    if (GIT_READ_ONLY.has(subcommand)) continue;
    const conditional = GIT_CONDITIONAL[subcommand];
    if (conditional) {
      const args = rawTail.split("$(")[0].trim();
      const ok = typeof conditional === "function" ? conditional(args) : conditional.test(args);
      if (ok) continue;
    }
    return true;
  }
  return false;
}

export function needsConfirm(command: string): boolean {
  return DESTRUCTIVE.some((p) => p.test(command)) || hasUnlistedGit(command);
}

export function isMutating(command: string): boolean {
  return needsConfirm(command) || MUTATING.some((p) => p.test(command));
}

export function isThrashing(writesPerFile: Map<string, number>): string | undefined {
  for (const [path, count] of writesPerFile) {
    if (count >= THRASH_LIMIT) return path;
  }
  return undefined;
}

// Mid-run checkpoint order: thrashing always stops the agent; a failed tool result means it is mid-fix,
// and stopping there only interrupts the fix (thrashing already bounds a fix that spirals).
export function midRunCheckpoint(
  thrashing: boolean,
  toolFailed: boolean,
): "force" | "defer" | "ask-decider" {
  if (thrashing) return "force";
  if (toolFailed) return "defer";
  return "ask-decider";
}

// Whether the Decider may auto-finish a task at all; anything else always goes to a person. Only a
// trivial task's result qualifies, and never one that hit the thrash limit. Plans are never
// auto-approved: approving one is the user's confirm of the agent's `propose` call.
export function deciderMayPass(effort: Effort, writesPerFile: Map<string, number>): boolean {
  return effort === "trivial" && isThrashing(writesPerFile) === undefined;
}
