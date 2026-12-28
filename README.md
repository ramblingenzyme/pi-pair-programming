# pi-pair-programming

A [pi](https://github.com/earendil-works/pi) extension that makes the agent work like a pair programmer: plan before building when the work deserves it, stop for review at sensible points, and compress code only after agreeing what to compress.

Pi ships no plan/review cycle. This extension adds one as a phase machine, enforced at the tool layer rather than by asking the model nicely.

## Install

Requires pi 0.87+ and Node 22.19+, pi's own minimum.

```sh
pnpm install
pi install ~/src/pi-pair-programming       # load in every session
pi -e ~/src/pi-pair-programming/index.ts   # or try it for one session
```

Judgment calls default to the user's current session model with thinking turned off. Override with `/judge-model` or `--pair-judge-model`. Without a usable model, or with `--pair-rules`, keyword rules make the calls instead.

## Phases

| Phase          | What the agent can do                                                                                                                                                               | How it ends                                                                                              |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| **IDLE**       | Nothing is tracked.                                                                                                                                                                 | Your next prompt starts a task.                                                                          |
| **DESIGN**     | Read only: edit and write are removed, and bash is limited to non-mutating commands. It explores the code with you and captures ideas, and writes a plan only when you ask for one. | You approve the plan: the agent proposes it with `propose` and you confirm, or you type `/continue`. |
| **BUILD**      | Everything.                                                                                                                                                                         | A checkpoint, forced, judged, or requested by the agent; or the agent finishing.                         |
| **CHECKPOINT** | Read only. It summarises its work, then discusses it with you.                                                                                                                      | You continue, re-plan, refine, or finish. From a refine checkpoint, you can also go back to building.    |
| **PROPOSE**    | Read only. It proposes what is worth compressing, meaning duplication that already exists in the code, not terseness. You discuss the proposal the way you discuss a checkpoint.    | You agree to the proposal.                                                                               |
| **REFINE**     | It compresses what you agreed, without changing behaviour.                                                                                                                          | The agent calls `checkpoint`, a failure stops it, or 4 edits to one file block further writes.   |
| **VIBE**       | Override mode. No phase enforcement, no checkpoints, no read-only restrictions. Work directly with the user.                                                                        | Toggle off to return to normal workflow.                                                    |
| **PLAN**       | Read-only for code. Explores larger work and records the plan as [ptah](https://github.com/ramblingenzyme/perankh) tasks (`ptah add`/`note`), breaking a big ask down once you agree. Durable decisions go through [ra](https://github.com/ramblingenzyme/perankh) (ADRs). | Toggle off to return to normal workflow.                                                    |

Each new prompt in IDLE is classified by effort. **Trivial** tasks go straight to BUILD. **Standard** and **complex** tasks start in DESIGN. For complex tasks the agent is told to explore the code before proposing a plan.

A fresh session opens a menu to choose the session mode: **Pair programming** (the normal phase workflow), **Vibe** (override mode), or **Plan** (read-only-for-code, breaking work into ptah tasks). It appears only when the session is empty, so resuming an existing session (with `pi -r` or `/resume`) never prompts; dismissing it defaults to pair programming. You can also switch mid-session with `/vibe` or `/plan`.

The rules of the whole workflow are appended to the system prompt. A short banner stating the current phase and what to do now goes to the model at the start of every prompt, again at every phase change, and again after compaction.

### Checkpoints

- **Mid-run in BUILD:** the judge decides whether enough has changed to deserve a look. Editing the same file 4 times forces a checkpoint whatever the judge says. No checkpoint happens on a turn where a tool failed, because the agent is presumably fixing it.
- **Mid-run in REFINE:** the reverse applies. A failed tool result forces a checkpoint at once, because a refactor that breaks something has a bug and shouldn't be fixed forward. After 4 edits to the same file, further writes are blocked until the agent checkpoints.
- **When a run finishes:** the review appears. The agent's last message serves as the summary.

At the review, choose **Discuss**, **Continue building** (or **Continue refining** and **Continue building** from a refine checkpoint), **Propose refinements**, or **Task done**. Typing a message instead starts a discussion, and the selector stays away until you leave with a command. The status line shows how to leave.

### Who decides what

- **Hard rules run first, and the judge can't override them.** These are confirmation for destructive commands and any git subcommand outside a read-only allowlist (`status`, `diff`, `log`, `show`, `blame`, `grep`, `ls-files`, `rev-parse`), read-only enforcement, the 4-edit limit, and which review gates the judge may pass at all.
- **The judge handles the ambiguous middle:** effort classification, and whether to stop for a mid-run checkpoint. It may also finish a trivial task without review.
- **You decide everything else:** approving plans, agreeing refinements, and leaving checkpoints. The agent can _propose_ moving on with `propose`, but you confirm it.

See [docs/adr](docs/adr) for the reasoning.

## Commands

| Command                            | Effect                                                                                                                  |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `/design <task>`                   | Start a task in DESIGN whatever its effort. At a checkpoint, `/design` goes back to DESIGN.                             |
| `/refine [what]`                   | Start a refinement task. At a checkpoint, propose refinements to the current task.                                      |
| `/continue`                        | Move on: approve the plan in DESIGN, leave a checkpoint to resume building or refining, or agree a refinement proposal. |
| `/done`                            | End the current task.                                                                                                   |
| `/vibe`                            | Toggle VIBE mode: no phase enforcement, no checkpoints, no read-only restrictions.                                       |
| `/plan`                            | Toggle PLAN mode: read-only for code, plan the work into ptah tasks.                                                     |
| `/phase`                           | Show the phase, effort and task.                                                                                        |
| `/judge-model [provider/model-id]` | Show or set the model for judgment calls. `/judge-model default` resets.                                                |

Running `rm -rf`, `sudo`, `git push --force`, `git reset --hard` or similar asks for confirmation in every phase. In print mode, with no UI to confirm, those commands are blocked.

## Agent tools

These tools are always present in all phases except IDLE, VIBE, and PLAN:

- **`propose`**: in discussion phases (DESIGN, CHECKPOINT — DISCUSSION, PROPOSE — DISCUSSION), the agent proposes moving on and you confirm with your last message quoted. In review states (CHECKPOINT, PROPOSE before you respond), the agent summarizes and waits.
- **`checkpoint`**: in working phases (BUILD, REFINE), the agent requests a checkpoint for review when something is worth a look, after a refinement round, or when a refinement fails.
- **`record_decision`**: record decisions with real impact on the outcome whenever they're made, specifying who made each decision (user or agent). Don't record trivial decisions.

## Flags

- `--pair-rules`: use keyword rules instead of the LLM judge.
- `--pair-judge-model provider/model-id`: model for judgment calls (overridden by `/judge-model`).

## Unattended use

In print mode (`pi -p`) nobody can confirm anything. Gates that need you stop the run, including every plan, so standard and complex tasks stop in DESIGN. Trivial tasks skip DESIGN, and the judge may still finish them, so `pi -p` with this extension can edit files and close trivial tasks without a person involved.

## Inspecting decisions

- **Judge calls:** every call is recorded in the session file as a `pair-judge` entry, with the question, the raw reply or error, and whether the rules answered instead.
- **Phase state:** saved as `pair-state` entries, which is what resuming restores.
- **Autonomous decisions:** saved as `pair-decisions` entries, recording choices the agent made without user approval.
- **Todos:** saved as `pair-todos` entries.

```sh
grep -o '"customType":"pair-judge"[^}]*}' ~/.pi/agent/sessions/<project>/<session>.jsonl
```

## Compaction

The extension provides phase-aware instructions for pi's compaction summarizer, so that when a session is compacted the workflow state (phase, task, effort, write counts) is preserved and work can resume correctly.

## Development

```sh
pnpm test    # node:test with expect-native
pnpm check   # tsc
```

| File                | Contents                                                                  |
| ------------------- | ------------------------------------------------------------------------- |
| `index.ts`          | Entry point: flag registration, extension wiring.                         |
| `machine.ts`        | The xstate phase machine, snapshot persistence, phase helpers.            |
| `tools.ts`          | Tool registration (`propose`, `checkpoint`, `record_decision`).           |
| `commands.ts`       | Slash commands (`/design`, `/continue`, `/refine`, `/done`, `/phase`, `/judge-model`). |
| `rules.ts`          | Hard rules (destructive and non-read-only git confirms, read-only enforcement, thrash limit). |
| `session-hooks.ts`  | `session_start`, `session_before_compact`, `session_compact` hook registration. |
| `turn-hooks.ts`     | `input`, `before_agent_start`, `tool_call`, `turn_end`, `agent_before_settle` hook registration. |
| `src/judge/config.ts` | Judge model resolution and session-scoped override persistence.         |
| `src/judge/decider.ts` | The `Decider` interface.                                               |
| `src/judge/llm-decider.ts` | The LLM judge.                                                     |
| `src/judge/rule-decider.ts` | Keyword-rule implementation.                                       |
| `footer.ts`         | Custom footer showing phase, effort, path, model, thinking level, cost, context usage. |
| `compaction.ts`     | Phase-aware compaction instructions for pi's summarizer.                  |
| `src/decisions/store.ts` | Decision store and persistence.                                      |
| `src/decisions/list.ts` | Decision list UI component.                                           |
| `src/todos/store.ts` | Todo store and persistence.                                              |
| `src/todos/list.ts` | Todo list UI component.                                                   |

The source must stay erasable TypeScript: no enums and no constructor parameter properties. `node --test` runs files through Node's type stripping, and `tsconfig.json` enforces this with `erasableSyntaxOnly`.
