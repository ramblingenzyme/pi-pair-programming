import { describe, expect, it } from "expect-native";
import { createActor } from "xstate";
import {
  type PairSnapshot,
  banner,
  isDiscussing,
  isReadOnly,
  isWorking,
  pairMachine,
  phaseOf,
  restorable,
} from "./machine.ts";

function started() {
  const actor = createActor(pairMachine);
  actor.start();
  return actor;
}

const phase = (actor: ReturnType<typeof started>) => phaseOf(actor.getSnapshot());

describe("pairMachine", () => {
  it("asks for checkpoint summaries as visible text", () => {
    const actor = started();
    actor.send({ type: "TASK", task: "t", effort: "trivial" });
    actor.send({ type: "CHECKPOINT" });

    expect(banner(actor.getSnapshot())).toContain(
      "Output a concise summary as visible text, not in reasoning tokens",
    );
  });

  it("routes trivial tasks straight to BUILD", () => {
    const actor = started();
    actor.send({ type: "TASK", task: "fix typo", effort: "trivial" });
    expect(phase(actor)).toBe("BUILD");
  });

  it("routes everything else through DESIGN, which needs approval", () => {
    const actor = started();
    actor.send({ type: "TASK", task: "add a flag", effort: "standard" });
    expect(phase(actor)).toBe("DESIGN");
    expect(isDiscussing(actor.getSnapshot())).toBe(true);
    actor.send({ type: "CHECKPOINT" });
    actor.send({ type: "WRITE", path: "a.ts" });
    expect(phase(actor)).toBe("DESIGN");
    expect(actor.getSnapshot().context.writesPerFile).toEqual([]);
    actor.send({ type: "CONTINUE" });
    expect(phase(actor)).toBe("BUILD");
  });

  it("counts writes per file and resets them on CONTINUE", () => {
    const actor = started();
    actor.send({ type: "TASK", task: "t", effort: "trivial" });
    actor.send({ type: "WRITE", path: "a.ts" });
    actor.send({ type: "WRITE", path: "a.ts" });
    actor.send({ type: "WRITE", path: "b.ts" });
    expect(actor.getSnapshot().context.writesPerFile).toEqual([
      ["a.ts", 2],
      ["b.ts", 1],
    ]);
    actor.send({ type: "CHECKPOINT" });
    actor.send({ type: "CONTINUE" });
    expect(phase(actor)).toBe("BUILD");
    expect(actor.getSnapshot().context.writesPerFile).toEqual([]);
  });

  it("counts writes in REFINE and resets them when refining resumes", () => {
    const actor = started();
    actor.send({ type: "TASK", task: "t", effort: "trivial" });
    actor.send({ type: "CHECKPOINT" });
    actor.send({ type: "REFINE" });
    actor.send({ type: "CONTINUE" });
    actor.send({ type: "WRITE", path: "a.ts" });
    expect(actor.getSnapshot().context.writesPerFile).toEqual([["a.ts", 1]]);
    actor.send({ type: "CHECKPOINT" });
    actor.send({ type: "CONTINUE" });
    expect(phase(actor)).toBe("REFINE");
    expect(actor.getSnapshot().context.writesPerFile).toEqual([]);
  });

  it("DONE clears the task from any phase", () => {
    const actor = started();
    actor.send({ type: "TASK", task: "t", effort: "complex" });
    actor.send({ type: "DONE" });
    expect(phase(actor)).toBe("IDLE");
    expect(actor.getSnapshot().context.task).toBeUndefined();
  });

  it("restores from a persisted snapshot", () => {
    const actor = started();
    actor.send({ type: "TASK", task: "t", effort: "standard" });
    const restored = createActor(pairMachine, {
      snapshot: JSON.parse(JSON.stringify(actor.getPersistedSnapshot())),
    });
    restored.start();
    expect(phase(restored)).toBe("DESIGN");
    expect(restored.getSnapshot().context.task).toBe("t");
  });

  it("refuses snapshots from an older machine shape", () => {
    const actor = started();
    actor.send({ type: "TASK", task: "t", effort: "trivial" });
    const current = actor.getPersistedSnapshot() as PairSnapshot;
    expect(restorable(current)).toBe(current);
    expect(
      restorable({ ...current, value: { session: "BUILD" } } as unknown as PairSnapshot),
    ).toBeUndefined();
    expect(restorable(undefined)).toBeUndefined();
  });

  it("discusses inside CHECKPOINT and leaves it on CONTINUE or DONE", () => {
    const actor = started();
    actor.send({ type: "TASK", task: "t", effort: "trivial" });
    actor.send({ type: "CHECKPOINT" });
    expect(isDiscussing(actor.getSnapshot())).toBe(false);
    actor.send({ type: "DISCUSS" });
    expect(phase(actor)).toBe("CHECKPOINT");
    expect(isDiscussing(actor.getSnapshot())).toBe(true);
    actor.send({ type: "CONTINUE" });
    expect(phase(actor)).toBe("BUILD");
    actor.send({ type: "CHECKPOINT" });
    expect(isDiscussing(actor.getSnapshot())).toBe(false);
    actor.send({ type: "DISCUSS" });
    actor.send({ type: "DONE" });
    expect(phase(actor)).toBe("IDLE");
  });

  it("refines by proposing read-only, then applying once agreed", () => {
    const actor = started();
    actor.send({ type: "TASK", task: "t", effort: "trivial" });
    actor.send({ type: "WRITE", path: "a.ts" });
    actor.send({ type: "CHECKPOINT" });
    actor.send({ type: "REFINE" });
    expect(phase(actor)).toBe("PROPOSE");
    expect(isReadOnly(actor.getSnapshot())).toBe(true);
    expect(actor.getSnapshot().context.writesPerFile).toEqual([]);
    actor.send({ type: "CHECKPOINT" });
    expect(phase(actor)).toBe("PROPOSE");
    actor.send({ type: "CONTINUE" });
    expect(phase(actor)).toBe("REFINE");
    expect(isReadOnly(actor.getSnapshot())).toBe(false);
  });

  it("continues a refinement checkpoint back into refining, and a build checkpoint into building", () => {
    const actor = started();
    actor.send({ type: "TASK", task: "t", effort: "trivial" });
    actor.send({ type: "CHECKPOINT" });
    actor.send({ type: "REFINE" });
    actor.send({ type: "CONTINUE" });
    actor.send({ type: "CHECKPOINT" });
    expect(isReadOnly(actor.getSnapshot())).toBe(true);
    actor.send({ type: "CONTINUE" });
    expect(phase(actor)).toBe("REFINE");
    actor.send({ type: "CHECKPOINT" });
    actor.send({ type: "DONE" });
    actor.send({ type: "TASK", task: "u", effort: "trivial" });
    actor.send({ type: "CHECKPOINT" });
    actor.send({ type: "CONTINUE" });
    expect(phase(actor)).toBe("BUILD");
  });

  it("goes back to BUILD from a refine checkpoint with RESUME_BUILD", () => {
    const actor = started();
    actor.send({ type: "TASK", task: "t", effort: "trivial" });
    actor.send({ type: "CHECKPOINT" });
    actor.send({ type: "REFINE" });
    actor.send({ type: "CONTINUE" });
    actor.send({ type: "CHECKPOINT" });
    expect(phase(actor)).toBe("CHECKPOINT");
    expect(actor.getSnapshot().context.refining).toBe(true);
    actor.send({ type: "RESUME_BUILD" });
    expect(phase(actor)).toBe("BUILD");
    expect(actor.getSnapshot().context.refining).toBe(false);
  });

  it("treats DESIGN and CHECKPOINT as read-only, BUILD and REFINE as working", () => {
    const actor = started();
    actor.send({ type: "TASK", task: "t", effort: "standard" });
    expect(isReadOnly(actor.getSnapshot())).toBe(true);
    expect(isWorking(actor.getSnapshot())).toBe(false);
    actor.send({ type: "CONTINUE" });
    expect(isReadOnly(actor.getSnapshot())).toBe(false);
    expect(isWorking(actor.getSnapshot())).toBe(true);
    actor.send({ type: "CHECKPOINT" });
    actor.send({ type: "DISCUSS" });
    expect(isReadOnly(actor.getSnapshot())).toBe(true);
    expect(isWorking(actor.getSnapshot())).toBe(false);
    actor.send({ type: "REFINE" });
    actor.send({ type: "CONTINUE" });
    expect(isWorking(actor.getSnapshot())).toBe(true);
  });

  it("starts a refinement task straight from IDLE, without an effort", () => {
    const actor = started();
    actor.send({ type: "REFINE", task: "the store and formatter" });
    expect(phase(actor)).toBe("PROPOSE");
    expect(isReadOnly(actor.getSnapshot())).toBe(true);
    expect(actor.getSnapshot().context).toMatchObject({
      task: "the store and formatter",
      refining: true,
    });
    expect(actor.getSnapshot().context.effort).toBeUndefined();
    actor.send({ type: "CONTINUE" });
    actor.send({ type: "CHECKPOINT" });
    actor.send({ type: "DONE" });
    expect(phase(actor)).toBe("IDLE");
  });

  it("starts in DESIGN on DESIGN event, even for trivial work, and re-plans from a checkpoint", () => {
    const actor = started();
    actor.send({ type: "DESIGN", task: "fix typo", effort: "trivial" });
    expect(phase(actor)).toBe("DESIGN");
    expect(actor.getSnapshot().context).toMatchObject({ task: "fix typo", effort: "trivial" });
    actor.send({ type: "CONTINUE" });
    actor.send({ type: "CHECKPOINT" });
    actor.send({ type: "DESIGN" });
    expect(phase(actor)).toBe("DESIGN");
    expect(actor.getSnapshot().context.task).toBe("fix typo");
  });

  it("discusses a refinement proposal read-only, and agrees from the discussion", () => {
    const actor = started();
    actor.send({ type: "REFINE", task: "t" });
    expect(phase(actor)).toBe("PROPOSE");
    expect(isDiscussing(actor.getSnapshot())).toBe(false);
    actor.send({ type: "DISCUSS" });
    expect(isDiscussing(actor.getSnapshot())).toBe(true);
    expect(isReadOnly(actor.getSnapshot())).toBe(true);
    actor.send({ type: "CONTINUE" });
    expect(phase(actor)).toBe("REFINE");
    expect(isDiscussing(actor.getSnapshot())).toBe(false);
  });

  it("toggles vibe mode on and off, preserving the workflow phase", () => {
    const actor = started();
    actor.send({ type: "TASK", task: "t", effort: "trivial" });
    expect(phase(actor)).toBe("BUILD");
    actor.send({ type: "SET_MODE", mode: "vibe" });
    expect(phase(actor)).toBe("VIBE");
    expect(isReadOnly(actor.getSnapshot())).toBe(false);
    expect(isWorking(actor.getSnapshot())).toBe(false);
    expect(isDiscussing(actor.getSnapshot())).toBe(false);
    actor.send({ type: "SET_MODE", mode: "pair" });
    expect(phase(actor)).toBe("BUILD");
    expect(isWorking(actor.getSnapshot())).toBe(true);
  });

  it("plan mode is read-only and suspends the workflow's working/review tags", () => {
    const actor = started();
    actor.send({ type: "TASK", task: "t", effort: "standard" });
    actor.send({ type: "CONTINUE" });
    expect(phase(actor)).toBe("BUILD");
    actor.send({ type: "SET_MODE", mode: "plan" });
    expect(phase(actor)).toBe("PLAN");
    expect(isReadOnly(actor.getSnapshot())).toBe(true);
    expect(isWorking(actor.getSnapshot())).toBe(false);
    actor.send({ type: "SET_MODE", mode: "pair" });
    expect(phase(actor)).toBe("BUILD");
    expect(isWorking(actor.getSnapshot())).toBe(true);
  });

  it("modes are mutually exclusive: vibe switches straight to plan, leaving to pair", () => {
    const actor = started();
    actor.send({ type: "SET_MODE", mode: "vibe" });
    expect(phase(actor)).toBe("VIBE");
    actor.send({ type: "SET_MODE", mode: "plan" });
    expect(phase(actor)).toBe("PLAN");
    actor.send({ type: "SET_MODE", mode: "pair" });
    expect(phase(actor)).toBe("IDLE");
  });

  it("vibe mode overrides read-only phases", () => {
    const actor = started();
    actor.send({ type: "TASK", task: "t", effort: "standard" });
    expect(phase(actor)).toBe("DESIGN");
    expect(isReadOnly(actor.getSnapshot())).toBe(true);
    actor.send({ type: "SET_MODE", mode: "vibe" });
    expect(phase(actor)).toBe("VIBE");
    expect(isReadOnly(actor.getSnapshot())).toBe(false);
    actor.send({ type: "SET_MODE", mode: "pair" });
    expect(phase(actor)).toBe("DESIGN");
    expect(isReadOnly(actor.getSnapshot())).toBe(true);
  });

  it("restores vibe mode from a persisted snapshot", () => {
    const actor = started();
    actor.send({ type: "TASK", task: "t", effort: "trivial" });
    actor.send({ type: "SET_MODE", mode: "vibe" });
    const restored = createActor(pairMachine, {
      snapshot: JSON.parse(JSON.stringify(actor.getPersistedSnapshot())),
    });
    restored.start();
    expect(phase(restored)).toBe("VIBE");
    restored.send({ type: "SET_MODE", mode: "pair" });
    expect(phase(restored)).toBe("BUILD");
  });
});
