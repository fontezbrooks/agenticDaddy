// The settings and skill builders that learned.test.ts, learned-2.test.ts and learned-3.test.ts
// share. Moved here, as they were, when the tests were split in three.
import { spawn } from "node:child_process";
import nodePath from "node:path";

import { saveLearned, skillsDir, ORIGIN } from "../hooks/lib/learned.ts";
import type { SaveResult, switchSkill } from "../hooks/lib/learned.ts";
import { tmp, write, PLUGIN } from "./helpers.ts";

export const SESSION = "learn-session-1";

export const FIELDS = {
  title: "Dates built in local time shift by a day",
  context:
    "Tests that compare calendar dates on machines in different time zones.",
  name: "date-in-utc",
  description:
    "Use when a date test fails only near midnight. Build the date in UTC.",
  scope: "global",
  problem:
    "A test that builds a date in local time fails for a few hours a day.",
  solution: "Build the date with Date.UTC and compare ISO strings.",
  example: "```js\nnew Date(Date.UTC(2025, 11, 31))\n```",
  when_to_use: "A date assertion is off by one day on some machines.",
  updates: "",
};

export const home = () => ({ HOME: tmp("ad-learn-") });

export type Home = ReturnType<typeof home>;

export type Fields = Readonly<Record<string, unknown>>;

export type SaveOptions = NonNullable<Parameters<typeof saveLearned>[1]>;

export type SwitchOptions = NonNullable<Parameters<typeof switchSkill>[1]>;

export const save = (
  env: Home,
  fields: Fields = {},
  options: SaveOptions = {}
) =>
  saveLearned(
    { ...FIELDS, ...fields },
    { session: SESSION, project: "proj", env, ...options }
  );

export const skillFile = (env: Home, name: string) =>
  nodePath.join(skillsDir(env), name, "SKILL.md");

export const today = () => new Date().toISOString().slice(0, 10);

// A skill a person wrote, with no agenticDaddy origin.
export const handWritten = (env: Home, name: string) =>
  write(
    skillFile(env, name),
    `---\nname: ${name}\ndescription: Use when jest timers hang async hooks\n---\n# Mine\n`
  );

export const LEARNED = nodePath.join(PLUGIN, "hooks", "lib", "learned.ts");

export const saveInProcess = (
  env: Home,
  fields: Fields,
  session: string
): Promise<SaveResult> => {
  const code = `import { saveLearned } from ${JSON.stringify(LEARNED)}; console.log(JSON.stringify(saveLearned(JSON.parse(process.argv[1]), { session: process.argv[2], project: 'proj' })));`;
  // oxlint-disable-next-line promise/avoid-new -- waits for a child process to end, as before
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        code,
        JSON.stringify({ ...FIELDS, ...fields }),
        session,
      ],
      { env: { HOME: env.HOME, PATH: process.env.PATH } }
    );
    let out = "";
    child.stdout.on("data", (d) => {
      out += d;
    });
    child.on("exit", () => resolve(JSON.parse(out)));
  });
};

export const daysAgo = (n: number) =>
  new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

export const agentRoot = (env: Home) =>
  nodePath.join(env.HOME, ".claude", "agenticdaddy");

// A learned skill as saveLearned() writes it, with the dates a test needs.
export const learnedOn = (
  env: Home,
  name: string,
  {
    learned,
    revisedOn = "",
    origin = ORIGIN,
  }: { learned: string; revisedOn?: string; origin?: string }
) =>
  write(
    skillFile(env, name),
    [
      "---",
      `name: ${name}`,
      `description: "Use when ${name} applies."`,
      "metadata:",
      `  origin: ${origin}`,
      "  scope: global",
      `  learned: ${learned}`,
      "  session: old-session",
      `  revised: ${revisedOn ? 1 : 0}`,
      `  revised_on: ${revisedOn}`,
      "---",
      `# ${name}`,
      "",
    ].join("\n")
  );

export const projectDir = () =>
  nodePath.join(tmp("ad-repo-"), ".claude", "skills");

export const ADDITION = {
  title: "Dates in UTC",
  addition: "Also build the date with Date.UTC in fixtures.",
};
