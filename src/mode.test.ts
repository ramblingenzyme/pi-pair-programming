import { describe, expect, it } from "expect-native";
import { createActor } from "xstate";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { pairMachine, phaseOf, type PairActor, type PairSnapshot } from "./machine.ts";
import type { DecisionStore } from "./decisions/store.ts";
import { setMode } from "./mode.ts";

// Fakes only for the calls setMode makes; the rest of each API is never reached.
function harness() {
  const sent: Array<{ content: string }> = [];
  const notified: string[] = [];
  const actor = createActor(pairMachine);
  actor.start();
  const pi = { sendMessage: (m: { content: string }) => sent.push(m) } as unknown as ExtensionAPI;
  const ctx = { ui: { notify: (msg: string) => notified.push(msg) } } as unknown as ExtensionContext;
  const decisions = { getState: () => ({ decisions: [] }) } as unknown as DecisionStore;
  const pair = actor as unknown as PairActor;
  return { pi, ctx, decisions, pair, snap: () => actor.getSnapshot() as PairSnapshot, sent, notified };
}

describe("setMode", () => {
  it("enters VIBE, tells the user, and announces the phase into context", () => {
    const h = harness();
    setMode(h.pi, h.ctx, h.pair, h.decisions, "vibe");
    expect(phaseOf(h.snap())).toBe("VIBE");
    expect(h.notified[0]).toContain("Vibe");
    expect(h.sent[0]?.content).toContain("[PHASE: VIBE]");
  });

  it("enters PLAN and announces its banner", () => {
    const h = harness();
    setMode(h.pi, h.ctx, h.pair, h.decisions, "plan");
    expect(phaseOf(h.snap())).toBe("PLAN");
    expect(h.notified[0]).toContain("Plan");
    expect(h.sent[0]?.content).toContain("[PHASE: PLAN]");
  });

  it("returns to pair from any mode, restoring the underlying workflow phase", () => {
    const h = harness();
    h.pair.send({ type: "TASK", task: "t", effort: "standard" });
    setMode(h.pi, h.ctx, h.pair, h.decisions, "plan");
    setMode(h.pi, h.ctx, h.pair, h.decisions, "pair");
    expect(phaseOf(h.snap())).toBe("DESIGN");
    expect(h.sent.at(-1)?.content).toContain("[PHASE: DESIGN]");
  });
});
