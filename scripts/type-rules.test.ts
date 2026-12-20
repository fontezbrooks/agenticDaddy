// Tests for scripts/type-rules.ts on small examples: each rule of the TypeScript port that tsc does
// not enforce is found, and what looks like it but is allowed is not.
import assert from "node:assert/strict";
import test from "node:test";

import { findingsIn } from "./type-rules.ts";

const rulesIn = (text: string): string[] =>
  findingsIn("example.ts", text).map((finding) => finding.rule);

// Catches: an `any` that hides a value from the checker, in any place a type can stand.
test("any is found as an annotation, a type argument, a return type and a cast", () => {
  assert.deepEqual(rulesIn("let a: any;\n"), ["any"]);
  assert.deepEqual(rulesIn("const list: Array<any> = [];\n"), ["any"]);
  assert.deepEqual(rulesIn("const f = (): any => 1;\n"), ["any"]);
  assert.deepEqual(rulesIn("const b = 1 as any;\n"), ["cast", "any"]);
});

// Catches: a cast other than `as const`, in either spelling.
test("a cast is found with as and with angle brackets, and as const is allowed", () => {
  assert.deepEqual(rulesIn("const a = JSON.parse('1') as number;\n"), ["cast"]);
  assert.deepEqual(rulesIn("const a = <number>JSON.parse('1');\n"), ["cast"]);
  assert.deepEqual(
    rulesIn("const a = JSON.parse('1') as unknown as string;\n"),
    ["cast", "cast"]
  );
  assert.deepEqual(rulesIn("const a = ['x', 'y'] as const;\n"), []);
});

// Catches: a `!` that says "not null" where a check belongs.
test("a non-null assertion is found, and a negation or an inequality is not", () => {
  assert.deepEqual(
    rulesIn("const m = new Map<string, number>();\nconst a = m.get('x')!;\n"),
    ["non-null assertion"]
  );
  assert.deepEqual(
    rulesIn(
      "const m = new Map<string, string>();\nconst a = m.get('x')!.length;\n"
    ),
    ["non-null assertion"]
  );
  assert.deepEqual(
    rulesIn(
      "const a = 1;\nconst b = !a;\nconst c = a !== 2;\nconst d = a != 3;\n"
    ),
    []
  );
});

// Catches: a comment that switches the checker off, wherever it stands.
test("the three comments that switch the checker off are found in any comment form", () => {
  assert.deepEqual(rulesIn("// @ts-nocheck\nconst a = 1;\n"), [
    "switch-off comment",
  ]);
  assert.deepEqual(
    rulesIn("const a = 1;\n// @ts-ignore\nconst b: string = a;\n"),
    ["switch-off comment"]
  );
  assert.deepEqual(rulesIn("/* @ts-expect-error */\nconst b: string = 1;\n"), [
    "switch-off comment",
  ]);
  assert.deepEqual(rulesIn("/**\n * @ts-ignore\n */\nconst b = 1;\n"), [
    "switch-off comment",
  ]);
  assert.deepEqual(
    rulesIn("const f = () => {\n  return 1;\n  // @ts-ignore\n};\n"),
    ["switch-off comment"]
  );
  assert.deepEqual(rulesIn("const a = 1; // @ts-ignore\n"), [
    "switch-off comment",
  ]);
});

// Catches: a check so broad that it refuses words, names and text that only look like the rules.
test("a word in prose, a string, a name or a property is no finding", () => {
  assert.deepEqual(
    rulesIn("// No @ts-ignore here, and no any.\nconst a = 1;\n"),
    []
  );
  assert.deepEqual(
    rulesIn("const a = '// @ts-ignore';\nconst b = `as any`;\n"),
    []
  );
  assert.deepEqual(
    rulesIn("const any = 1;\nconst o = { any: 2 };\nconst c = o.any + any;\n"),
    []
  );
  assert.deepEqual(
    rulesIn(
      "const a: unknown = 1;\nconst b = { x: 1 } satisfies { x: number };\n"
    ),
    []
  );
});

test("a finding names its file, line and column", () => {
  assert.deepEqual(findingsIn("src/a.ts", "const a = 1;\nlet b: any;\n"), [
    { column: 8, file: "src/a.ts", line: 2, rule: "any" },
  ]);
});
