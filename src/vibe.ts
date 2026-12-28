import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { PairActor } from "./machine.ts";
import { bannerMessage, phaseOf } from "./machine.ts";
import type { DecisionStore } from "./decisions/store.ts";

// The one definition of entering/leaving vibe mode: flip the mode region, tell the user, and
// announce the resulting phase into context. /vibe and the session-start chooser both call this
// so the two can't drift into different ways of entering the mode.
export function toggleVibe(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  actor: PairActor,
  decisions: DecisionStore,
): void {
  actor.send({ type: "TOGGLE_VIBE" });
  ctx.ui.notify(
    phaseOf(actor.getSnapshot()) === "VIBE" ? "Vibe mode on" : "Vibe mode off",
    "info",
  );
  pi.sendMessage(bannerMessage(actor.getSnapshot(), decisions.getState().decisions));
}
