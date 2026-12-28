import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Mode, PairActor } from "./machine.ts";
import { bannerMessage, phaseOf } from "./machine.ts";
import type { DecisionStore } from "./decisions/store.ts";

const MODE_LABEL: Record<Mode, string> = {
  pair: "Pair programming",
  vibe: "Vibe",
  plan: "Plan",
};

// The one definition of switching session mode: set the mode, tell the user, and announce the
// resulting phase into context (before_agent_start only banners once a task exists, and a fresh
// session has none). /vibe, /plan and the session-start chooser all call this so they can't drift.
export function setMode(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  actor: PairActor,
  decisions: DecisionStore,
  mode: Mode,
): void {
  actor.send({ type: "SET_MODE", mode });
  const phase = phaseOf(actor.getSnapshot());
  ctx.ui.notify(
    `Mode: ${MODE_LABEL[mode]} (phase ${phase})`,
    mode === "pair" ? "info" : "warning",
  );
  pi.sendMessage(bannerMessage(actor.getSnapshot(), decisions.getState().decisions));
}
