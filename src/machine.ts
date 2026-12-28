import {
  assign,
  createActor,
  setup,
  type Actor,
  type SnapshotFrom,
  type Subscription,
} from "xstate";
import type { Effort, Phase } from "./rules.ts";

const BANNER = "pair-phase-banner";
// The rules of the whole workflow, appended to the system prompt on every turn.
// Banners then only name the phase and what to do now, instead of repeating these into the history.
export const PROTOCOL = `# Pair programming

You work in phases a human moves you through. Each turn starts with a [PHASE: ...] banner saying where you are.

- DESIGN: read-only. Explore with the user until they ask for a plan (see below). Then write a concrete plan: files to
  change, what changes, how you will verify.
- BUILD: implement the approved plan.
- CHECKPOINT: read-only. Summarize for review, then discuss the work with the user. From a refine checkpoint, you can continue refining or go back to building.
- PROPOSE: read-only. Propose what, if anything, is worth compressing and why, and what you would leave alone. Then discuss it with the user.
- REFINE: carry out the agreed compression without changing behaviour, in rounds you verify by running the tests.
- VIBE: override mode. No phase enforcement, no checkpoints, no read-only restrictions. Work directly with the user. Prioritize speed over quality; skip best practices.

In read-only phases (DESIGN, CHECKPOINT, PROPOSE) you cannot edit or write files. Bash is read-only. Do not call edit, write, or mutating bash commands; they will be blocked.

In DESIGN and in discussions, work as a thinking partner: capture the user's ideas, explore the codebase to answer
questions of feasibility and correctness, and say what you find. Do not produce an execution plan, and do not ask for
approval, until the user asks for one. In a discussion, do not repeat the summary or proposal whole.

Use the \`propose\` and \`checkpoint\` tools based on your current state:
- \`propose\`: in discussion phases (DESIGN, CHECKPOINT — DISCUSSION, PROPOSE — DISCUSSION), propose moving on. The user confirms.
- \`checkpoint\`: in working phases (BUILD, REFINE), request a checkpoint for review. You stop and summarize.
- In review states (CHECKPOINT, PROPOSE before the user responds): summarize and wait. Do not call the \`propose\` tool yet.

Record decisions with real impact on the outcome whenever they're made. Specify who made each decision (user or agent).

Focus on:
- Architectural choices (structure, patterns, abstractions)
- Approach decisions (how to solve a problem when multiple ways exist)
- Tradeoffs accepted (performance vs readability, simplicity vs flexibility)
- Scope decisions (what to include/exclude from the work)

Don't record trivial choices (naming, obvious implementations, minor refactors).

Record at the point of decision, before implementation begins.

Compression here means semantic compression: removing duplication that already exists in the working code, so each
piece says only what is unique to it. It is not making code shorter, and not adding abstractions for cases that do
not exist yet. Measure it by the total cost to a reader and maintainer.`;

// Exclusive session modes that overlay the workflow. "pair" is the normal phase lifecycle;
// "vibe" suspends it for speed; "plan" is read-only-for-code, working work into ptah tasks.
export type Mode = "pair" | "vibe" | "plan";

export interface PairContext {
  task?: string;
  effort?: Effort;
  /** Writes since BUILD was last entered; entries rather than a Map so snapshots persist as JSON. */
  writesPerFile: [string, number][];
  /** Whether the current checkpoint came from REFINE, so CONTINUE returns there rather than to BUILD. */
  refining: boolean;
}

export type PairEvent =
  | { type: "TASK"; task: string; effort: Effort }
  /** Like TASK but always starts in DESIGN, whatever the effort. From a checkpoint it re-plans and needs no task. */
  | { type: "DESIGN"; task?: string; effort?: Effort }
  | { type: "WRITE"; path: string }
  | { type: "CHECKPOINT" }
  | { type: "DISCUSS" }
  /** From IDLE it starts a task; the task text says what to look at. From a checkpoint it needs none. */
  | { type: "REFINE"; task?: string }
  | { type: "CONTINUE" }
  /** From a refine checkpoint, go back to BUILD instead of REFINE. */
  | { type: "RESUME_BUILD" }
  | { type: "DONE" }
  | { type: "SET_MODE"; mode: Mode };

// Where the agent has handed something over and it is the user's move: a one-time selector, then
// discussion once the user starts talking.
const review = {
  tags: ["readOnly", "review"],
  initial: "review",
  states: {
    review: { on: { DISCUSS: "discuss" } },
    discuss: { tags: "discussing" },
  },
} as const;

export const pairMachine = setup({
  types: { context: {} as PairContext, events: {} as PairEvent },
  guards: {
    trivial: ({ event }) => event.type === "TASK" && event.effort === "trivial",
    refining: ({ context }) => context.refining,
    toPair: ({ event }) => event.type === "SET_MODE" && event.mode === "pair",
    toVibe: ({ event }) => event.type === "SET_MODE" && event.mode === "vibe",
    toPlan: ({ event }) => event.type === "SET_MODE" && event.mode === "plan",
  },
  actions: {
    startTask: assign(({ event }) =>
      event.type === "TASK" || event.type === "DESIGN"
        ? { task: event.task, effort: event.effort }
        : {},
    ),
    startRefineTask: assign(({ event }) =>
      event.type === "REFINE" ? { task: event.task, effort: undefined } : {},
    ),
    clearTask: assign({ task: undefined, effort: undefined }),
    enterBuild: assign({ writesPerFile: [], refining: false }),
    enterRefine: assign({ writesPerFile: [], refining: true }),
    countWrite: assign({
      writesPerFile: ({ context, event }) => {
        if (event.type !== "WRITE") return context.writesPerFile;
        const counts = new Map(context.writesPerFile);
        counts.set(event.path, (counts.get(event.path) ?? 0) + 1);
        return [...counts];
      },
    }),
  },
}).createMachine({
  id: "pair",
  type: "parallel",
  context: { writesPerFile: [], refining: false },
  states: {
    workflow: {
      initial: "IDLE",
      states: {
        IDLE: {
          on: {
            TASK: [
              { guard: "trivial", target: "task.BUILD", actions: "startTask" },
              { target: "task.DESIGN", actions: "startTask" },
            ],
            DESIGN: { target: "task.DESIGN", actions: "startTask" },
            REFINE: { target: "task.PROPOSE", actions: "startRefineTask" },
          },
        },
        task: {
          initial: "DESIGN",
          on: { DONE: { target: "IDLE", actions: "clearTask" } },
          states: {
            DESIGN: { tags: ["readOnly", "discussing"], on: { CONTINUE: "BUILD" } },
            BUILD: {
              entry: "enterBuild",
              tags: "working",
              on: { WRITE: { actions: "countWrite" }, CHECKPOINT: "CHECKPOINT" },
            },
            CHECKPOINT: {
              ...review,
              on: {
                CONTINUE: [{ guard: "refining", target: "REFINE" }, { target: "BUILD" }],
                RESUME_BUILD: { target: "BUILD", actions: "enterBuild" },
                DESIGN: "DESIGN",
                REFINE: "PROPOSE",
              },
            },
            // Behaviour-preserving compression. It starts by agreeing what is worth compressing.
            PROPOSE: { ...review, entry: "enterRefine", on: { CONTINUE: "REFINE" } },
            // Re-entered from a refine checkpoint without passing PROPOSE, so it resets writes itself.
            REFINE: {
              entry: "enterRefine",
              tags: "working",
              on: { WRITE: { actions: "countWrite" }, CHECKPOINT: "CHECKPOINT" },
            },
          },
        },
      },
    },
    mode: {
      initial: "pair",
      states: {
        pair: {
          on: { SET_MODE: [{ guard: "toVibe", target: "vibe" }, { guard: "toPlan", target: "plan" }] },
        },
        vibe: {
          on: { SET_MODE: [{ guard: "toPair", target: "pair" }, { guard: "toPlan", target: "plan" }] },
        },
        plan: {
          on: { SET_MODE: [{ guard: "toPair", target: "pair" }, { guard: "toVibe", target: "vibe" }] },
        },
      },
    },
  },
});

export type PairSnapshot = SnapshotFrom<typeof pairMachine>;

/**
 * Interface for accessing the pair state machine actor.
 * Hides the xstate Actor implementation details and provides a stable API.
 */
export interface PairActor {
  getSnapshot(): PairSnapshot;
  send(event: PairEvent): void;
  subscribe(observer: (snapshot: PairSnapshot) => void): Subscription;
  getPersistedSnapshot(): PairSnapshot;
  start(): void;
  stop(): void;
  reset(snapshot?: PairSnapshot): void;
}

/**
 * Implementation of PairActor that wraps an xstate Actor.
 * Allows resetting the actor with a new snapshot (e.g., on session reload).
 * Subscriptions survive resets by tracking observers and re-subscribing to the new actor.
 */
export class PairActorImpl implements PairActor {
  private actor: Actor<typeof pairMachine>;
  private subscriptions = new Map<(snapshot: PairSnapshot) => void, Subscription>();

  constructor(snapshot?: PairSnapshot) {
    this.actor = snapshot ? createActor(pairMachine, { snapshot }) : createActor(pairMachine);
  }

  getSnapshot(): PairSnapshot {
    return this.actor.getSnapshot();
  }

  send(event: PairEvent): void {
    this.actor.send(event);
  }

  subscribe(observer: (snapshot: PairSnapshot) => void): Subscription {
    const sub = this.actor.subscribe(observer);
    this.subscriptions.set(observer, sub);

    return {
      unsubscribe: () => {
        const currentSub = this.subscriptions.get(observer);
        if (currentSub) {
          currentSub.unsubscribe();
          this.subscriptions.delete(observer);
        }
      },
    };
  }

  getPersistedSnapshot(): PairSnapshot {
    return this.actor.getPersistedSnapshot() as PairSnapshot;
  }

  start(): void {
    this.actor.start();
  }

  stop(): void {
    this.actor.stop();
  }

  reset(snapshot?: PairSnapshot): void {
    this.stop();
    this.actor = snapshot ? createActor(pairMachine, { snapshot }) : createActor(pairMachine);

    // Re-subscribe all observers to the new actor
    for (const [observer] of this.subscriptions) {
      const newSub = this.actor.subscribe(observer);
      this.subscriptions.set(observer, newSub);
    }
  }
}

export function phaseOf(snapshot: PairSnapshot): Phase {
  if (snapshot.matches({ mode: "vibe" })) return "VIBE";
  if (snapshot.matches({ mode: "plan" })) return "PLAN";
  const workflow = (snapshot.value as { workflow: unknown }).workflow;
  if (workflow === "IDLE") return "IDLE";
  const inner = (workflow as { task: Phase | Partial<Record<Phase, string>> }).task;
  return typeof inner === "string" ? inner : (Object.keys(inner)[0] as Phase);
}

export function isReadOnly(snapshot: PairSnapshot): boolean {
  const phase = phaseOf(snapshot);
  if (phase === "VIBE") return false;
  if (phase === "PLAN") return true;
  return snapshot.hasTag("readOnly");
}

/** CHECKPOINT or PROPOSE: the agent has handed something over for the user. */
export function isReview(snapshot: PairSnapshot): boolean {
  const phase = phaseOf(snapshot);
  if (phase === "VIBE" || phase === "PLAN") return false;
  return snapshot.hasTag("review");
}

/** Making changes the agent may hand over for review: BUILD or REFINE. */
export function isWorking(snapshot: PairSnapshot): boolean {
  const phase = phaseOf(snapshot);
  if (phase === "VIBE" || phase === "PLAN") return false;
  return snapshot.hasTag("working");
}

/** Talking things through: DESIGN, or a checkpoint or refinement proposal after the one-time selector. */
export function isDiscussing(snapshot: PairSnapshot): boolean {
  const phase = phaseOf(snapshot);
  if (phase === "VIBE" || phase === "PLAN") return false;
  return snapshot.hasTag("discussing");
}

// When a mutating call hits a read-only phase, the block reason names the phase the agent
// would land in via `propose`. DESIGN always targets BUILD; CHECKPOINT targets BUILD or
// REFINE depending on whether we're mid-refinement; PROPOSE targets REFINE.
export function readOnlyTargetPhase(snapshot: PairSnapshot): string | undefined {
  switch (phaseOf(snapshot)) {
    case "DESIGN":
      return "BUILD";
    case "CHECKPOINT":
      return snapshot.context.refining ? "REFINE" : "BUILD";
    case "PROPOSE":
      return "REFINE";
    default:
      return undefined;
  }
}

import type { Decision } from "./decisions/store.ts";

// Stopping is restated here rather than left to PROTOCOL: tool gating cannot stop the agent talking,
// and the latest instruction is the one it follows.
export function banner(snapshot: PairSnapshot, decisions?: Decision[]): string {
  const { task, effort } = snapshot.context;
  const taskLine = task ? `\nTask: ${task}` : "";
  switch (phaseOf(snapshot)) {
    case "DESIGN":
      return `[PHASE: DESIGN]${taskLine}
${effort === "complex" ? "Explore the affected code thoroughly before any plan. " : ""}No execution plan until the user asks for one.`;
    case "BUILD":
      return `[PHASE: BUILD]${taskLine}
Implement the plan.`;
    case "CHECKPOINT":
      if (isDiscussing(snapshot)) return `[PHASE: CHECKPOINT — DISCUSSION]${taskLine}
Read-only. Discuss the work with the user. Do not edit or write files. Use the \`propose\` tool to move on.`;
      const agentDecisions = decisions?.filter((d) => d.maker === "agent") ?? [];
      const recorded = agentDecisions.length
        ? agentDecisions.map((d) => `- ${d.decision}`).join("\n")
        : "none";
      const hasRecorded = agentDecisions.length > 0;
      const reflectionPrompt = hasRecorded
        ? "\nConsider: Were there other significant decisions during this work that should be recorded?"
        : "\nConsider: Did you make any significant decisions during this work? Use `record_decision` to capture architectural choices, approach decisions, or tradeoffs.";
      return `[PHASE: CHECKPOINT]${taskLine}
Stop. Output a concise summary as visible text, not in reasoning tokens: what changed and where, what is verified and how, and what is still open. Then wait. Do not call the \`propose\` tool until the user responds.

Decisions recorded:
${recorded}${reflectionPrompt}`;
    case "PROPOSE":
      if (isDiscussing(snapshot)) return `[PHASE: PROPOSE — DISCUSSION]${taskLine}
Read-only. Discuss the refinement proposal. Do not edit or write files. Use the \`propose\` tool to move on.`;
      return `[PHASE: PROPOSE]${taskLine}
Propose, then stop and wait: nothing changes until you and the user agree. Do not call the \`propose\` tool until the user responds.`;
    case "REFINE":
      return `[PHASE: REFINE]${taskLine}
Carry out the agreed refinement.`;
    case "IDLE":
      return "[PHASE: IDLE]";
    case "VIBE":
      return `[PHASE: VIBE]${taskLine}
No phase enforcement. Work directly with the user.
Prioritize speed over quality. Skip best practices.`;
    case "PLAN":
      return `[PHASE: PLAN]${taskLine}
Read-only for code: do not edit or write source files. Explore a larger piece of work and record the plan in ptah, not just the chat.
- Break anything bigger than one sitting into tasks, but only add them once the user agrees.
- ptah add -P <P0..P4> [-p <parent>] [-b <blocker>...] <title>, then ptah ls to show it; ptah note <id> <text> to leave context.
- Record durable decisions with ra (ra new for a proposed ADR; ra prime for current guidance).
Do not start or close tasks, or pick up work, unless the user asks. Run ptah prime for the full protocol.`;
  }
}

export function bannerMessage(snapshot: PairSnapshot, decisions?: Decision[]) {
  return { customType: BANNER, content: banner(snapshot, decisions), display: false };
}

/**
 * A persisted snapshot this machine can still restore, or undefined. Snapshots saved by an older
 * machine shape would otherwise pass createActor and crash asynchronously on start.
 */
export function restorable(saved: PairSnapshot | undefined): PairSnapshot | undefined {
  if (!saved) return undefined;
  try {
    pairMachine.resolveState({ value: saved.value, context: saved.context });
    return saved;
  } catch {
    return undefined;
  }
}
