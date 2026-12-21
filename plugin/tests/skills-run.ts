// The settings and helpers that skills.test.ts and skills-2.test.ts share. Moved here, as they were,
// when the tests were split in two.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import nodePath from "node:path";

import { PLUGIN, env, git } from "./helpers.ts";

export const SKILLS = nodePath.join(PLUGIN, "skills");

// The front matter as { key: value }, read line by line. A value that runs onto a second line is not seen, as in load.
export const frontMatter = (name: string): Record<string, string> => {
  const lines = readFileSync(
    nodePath.join(SKILLS, name, "SKILL.md"),
    "utf-8"
  ).split("\n");
  assert.equal(lines[0], "---", `${name}: no front matter`);
  const end = lines.indexOf("---", 1);
  assert.ok(end > 0, `${name}: front matter is not closed`);
  return Object.fromEntries(
    lines.slice(1, end).map((line) => {
      const colon = line.indexOf(":");
      assert.ok(
        colon > 0 && !/^\s/u.test(line),
        `${name}: front matter line is not "key: value": ${line}`
      );
      return [line.slice(0, colon), line.slice(colon + 1).trim()];
    })
  );
};

export const front = (name: string) => frontMatter(name);

export const LIMIT = 6144;

export const skillText = (path: string) => {
  const file = nodePath.join(SKILLS, path);
  return existsSync(file) ? readFileSync(file, "utf-8") : "";
};

export const fenced = (text: string, language: string) =>
  text.match(
    new RegExp(`^\`\`\`${language}\\n([\\s\\S]*?)^\`\`\`$`, "mu")
  )?.[1] ?? "";

// Claude Code puts the plugin's folder in place of its variable when it loads the text.
export const lookLine = (plugin: string) =>
  fenced(skillText("index/SKILL.md"), "sh").replaceAll(
    // oxlint-disable-next-line no-template-curly-in-string -- the variable Claude Code fills in, not a placeholder of this file
    "${CLAUDE_PLUGIN_ROOT}",
    plugin
  );

export const LOOK = lookLine(PLUGIN);

export const SHELLS = ["sh", "bash", "zsh", "dash"].filter(
  (shell) => spawnSync(shell, ["-c", "true"]).status === 0
);

export const TEMPLATE = fenced(skillText("index/SKILL.md"), "markdown");

// Claude Code puts the plugin's bin folder on the PATH of the model's shell. The node that runs this test runs ad.ts,
// and no other ad.ts on this machine is found: the person's installed copy is on the PATH of a session.
export const pathWith = (plugin: string) =>
  [
    nodePath.join(plugin, "bin"),
    nodePath.dirname(process.execPath),
    ...(process.env.PATH ?? "")
      .split(nodePath.delimiter)
      .filter((dir) => dir && !existsSync(nodePath.join(dir, "ad.ts"))),
  ].join(nodePath.delimiter);

// What the look prints: the path of the index, its state, and the lines under the state.
export const look = (
  cwd: string,
  home: string,
  shell = "sh",
  args: readonly string[] = ["-c", LOOK],
  plugin = PLUGIN
) => {
  const r = spawnSync(shell, args, {
    cwd,
    env: env(home, { PATH: pathWith(plugin) }),
    encoding: "utf-8",
  });
  const lines = r.stdout.trimEnd().split("\n");
  const value = (label: string) =>
    lines
      .find((line) => line.startsWith(`${label}: `))
      ?.slice(label.length + 2) ?? null;
  return {
    status: r.status,
    stderr: r.stderr,
    path: value("Index"),
    state: value("State"),
    rest: lines.slice(
      lines.findIndex((line) => line.startsWith("State: ")) + 1
    ),
  };
};

export const commitAll = (cwd: string) => {
  git(cwd, "add", "-A");
  git(cwd, "commit", "-qm", "more");
};
