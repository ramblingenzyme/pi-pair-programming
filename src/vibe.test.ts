import { describe, expect, it } from "expect-native";
import { createActor } from "xstate";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { pairMachine, phaseOf, type PairActor, type PairSnapshot } from "./machine.ts";
import type { DecisionStore } from "./decisions/store.ts";
import { toggleVibe } from "./vibe.ts";

// Fakes only for the calls toggleVibe makes; the rest of each API is never reached.
function harness() {
  const sent: Array<{ content: string }> = [];
  const notified: string[] = [];
  const actor = createActor(pairMachine);
  actor.start();
  const pi = { sendMessage: (m: { content: string }) => sent.push(m) } as unknown as ExtensionAPI;
  const ctx = {
    ui: { notify: (msg: string) => notified.push(msg) },
  } as unknown as ExtensionContext;
  const decisions = { getState: () => ({ decisions: [] }) } as unknown as DecisionStore;
  const pair = actor as unknown as PairActor;
  return {
    pi,
    ctx,
    decisions,
    pair,
    snap: () => actor.getSnapshot() as PairSnapshot,
    sent,
    notified,
  };
}

describe("toggleVibe", () => {
  it("enters VIBE, tells the user, and announces the phase into context", () => {
    const h = harness();
    toggleVibe(h.pi, h.ctx, h.pair, h.decisions);
    expect(phaseOf(h.snap())).toBe("VIBE");
    expect(h.notified).toEqual(["Vibe mode on"]);
    expect(h.sent[0]?.content).toContain("[PHASE: VIBE]");
  });

  it("leaves VIBE back to IDLE and reports it off", () => {
    const h = harness();
    toggleVibe(h.pi, h.ctx, h.pair, h.decisions);
    h.sent.length = 0;
    h.notified.length = 0;
    toggleVibe(h.pi, h.ctx, h.pair, h.decisions);
    expect(phaseOf(h.snap())).toBe("IDLE");
    expect(h.notified).toEqual(["Vibe mode off"]);
    expect(h.sent[0]?.content).toContain("[PHASE: IDLE]");
  });
});
