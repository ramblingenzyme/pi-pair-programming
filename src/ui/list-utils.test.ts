import type { Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { expect, it } from "expect-native";
import { renderListItem } from "./list-utils.ts";

const theme = {
  fg: (_color: string, text: string) => `\x1b[36m${text}\x1b[39m`,
  strikethrough: (text: string) => `\x1b[9m${text}\x1b[29m`,
} as unknown as Theme;

const WIDTH = 30;
const text = "Persist snapshots in the session file so that branching restores the right phase";
const words = (lines: string[]) =>
  lines.join(" ").replace(/\x1b\[[\d;]*m/g, "").split(/\s+/).filter(Boolean);

for (const isDone of [false, true]) {
  it(`selected item shows its full text within the width (done: ${isDone})`, () => {
    const lines = renderListItem(theme, 0, 0, isDone, text, WIDTH);
    expect(words(lines).slice(3)).toEqual(text.split(" "));
    for (const line of lines) expect(visibleWidth(line) <= WIDTH).toBe(true);
  });
}

it("unselected item stays on one line", () => {
  expect(renderListItem(theme, 1, 0, false, text, WIDTH).length).toBe(1);
});
