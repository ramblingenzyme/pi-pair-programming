import { describe, expect, it } from "expect-native";
import {
  deciderMayPass,
  isMutating,
  isThrashing,
  midRunCheckpoint,
  needsConfirm,
} from "./rules.ts";

describe("needsConfirm", () => {
  for (const command of [
    "rm -rf build",
    "sudo make install",
    "git push -f origin main",
    "git reset --hard HEAD~1",
    "chmod 0777 file",
    "chmod 4777 file",
    "chmod 777 file",
    "git restore .",
    "git branch -D main",
    "git branch -d merged",
    "git commit -m x",
    "git status && git commit -am x",
    "git --no-pager log; git push",
    "find . -name '*.ts' -delete",
    "find . -exec rm {} +",
  ]) {
    it(`catches ${command}`, () => expect(needsConfirm(command)).toBe(true));
  }
  for (const command of [
    "ls -la",
    "git status",
    "git --no-pager diff",
    "git -C src log --oneline | head",
    "git show HEAD:src/rules.ts",
    "git rev-list --count HEAD",
    "git merge-base main HEAD",
    "git cat-file -p abc123",
    "git check-ignore node_modules",
    "git merge-tree --write-tree main HEAD",
    "cat .gitignore",
    "rm file.txt",
    "npm test",
    "find . -name '*.ts'",
  ]) {
    it(`allows ${command}`, () => expect(needsConfirm(command)).toBe(false));
  }
});

describe("isMutating", () => {
  for (const command of [
    "cat a.ts",
    "grep -rn foo .",
    "git log --oneline",
    "git rev-list -1 v1.0",
    "git merge-base --is-ancestor a b",
    "ls 2>&1",
    "cmd 2>/dev/null | head",
    "cmd 2> /dev/null",
    "cmd >&2",
    "perl -ne 'print if /x/' f",
    "git stash list",
    "git stash show -p",
    "git remote",
    "git remote -v",
    "git remote show origin",
    "git branch -a",
    "git branch --show-current",
    "git tag",
    "git tag -l 'v*'",
    "git config user.name",
    "git config --list",
    "git config --get remote.origin.url",
  ]) {
    it(`allows ${command} in read-only phases`, () => expect(isMutating(command)).toBe(false));
  }
  for (const command of [
    "echo x > a.ts",
    "sed -i s/a/b/ f",
    "npm install left-pad",
    "git commit -m x",
    "mv a b",
    "cmd 2>file",
    "cmd &>file",
    "cmd >&file",
    "perl -pi -e s/a/b/ f",
    "git rm a.ts",
    "git stash",
    "git stash pop",
    "git stash push -- .",
    "git remote add upstream https://example.com",
    "git remote remove upstream",
    "git branch feature-x",
    "git branch -d merged",
    "git tag v1.0",
    "git config user.email a@b.c",
    "git diff --output=patch.txt",
  ]) {
    it(`blocks ${command} in read-only phases`, () => expect(isMutating(command)).toBe(true));
  }
});

describe("isThrashing", () => {
  it("fires at the limit, not before", () => {
    expect(isThrashing(new Map([["a.ts", 3]]))).toBeUndefined();
    expect(isThrashing(new Map([["a.ts", 4]]))).toBe("a.ts");
  });
});

describe("midRunCheckpoint", () => {
  it("forces on thrashing even mid-fix, defers mid-fix otherwise, else asks the Decider", () => {
    expect(midRunCheckpoint(true, true)).toBe("force");
    expect(midRunCheckpoint(false, true)).toBe("defer");
    expect(midRunCheckpoint(false, false)).toBe("ask-decider");
  });
});

describe("deciderMayPass", () => {
  const none = new Map<string, number>();

  it("lets the Decider pass only a trivial result", () => {
    expect(deciderMayPass("trivial", none)).toBe(true);
    expect(deciderMayPass("standard", none)).toBe(false);
    expect(deciderMayPass("complex", none)).toBe(false);
  });

  it("never lets the Decider pass work that hit the thrash limit", () => {
    expect(deciderMayPass("trivial", new Map([["a.ts", 4]]))).toBe(false);
  });
});
