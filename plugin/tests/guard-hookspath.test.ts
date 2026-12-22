// guard and `git config core.hooksPath`: a read goes through, a change is denied, and so is a
// command guard can't read with certainty. Which spelling reads and which writes was tried with
// git 2.56.1 in a scratch repo: git stops reading options at the name, so a word after the name
// is a value, also one that looks like an option.
import assert from "node:assert/strict";
import test from "node:test";

import { clean, guard } from "./guard-run.ts";
import { must } from "./helpers.ts";

const CHANGING =
  "Changing core.hooksPath turns the git hooks off. Leave it alone and fix what the hook reports.";

/** Name, command. Each only reads the setting. */
const READ: readonly (readonly [string, string])[] = [
  ["the name alone", "git config core.hooksPath"],
  ["the name in lower case", "git config core.hookspath"],
  ["the name in quotes", 'git config --get "core.hooksPath"'],
  ["--get", "git config --get core.hooksPath"],
  ["--get-all", "git config --get-all core.hooksPath"],
  ["--get-regexp", "git config --get-regexp core.hooksPath"],
  [
    "--get-urlmatch with its URL",
    "git config --get-urlmatch core.hooksPath https://example.com",
  ],
  ["git config get", "git config get core.hooksPath"],
  [
    "a redirect after the name, which the shell takes out",
    "git config core.hooksPath 2>/dev/null",
  ],
  [
    "git config get --all --show-origin",
    "git config get --all --show-origin core.hooksPath",
  ],
  ["git config get --regexp", "git config get --regexp core.hooksPath"],
  [
    "git config get --url <url>",
    "git config get --url https://example.com core.hooksPath",
  ],
  ["git config get --global", "git config get --global core.hooksPath"],
  ["--global --get", "git config --global --get core.hooksPath"],
  ["--local", "git config --local core.hooksPath"],
  ["--system --get", "git config --system --get core.hooksPath"],
  ["--worktree", "git config --worktree core.hooksPath"],
  ["--file <f>", "git config --file .git/config core.hooksPath"],
  ["-f <f> --get", "git config -f .git/config --get core.hooksPath"],
  ["--file=<f> --get", "git config --file=.git/config --get core.hooksPath"],
  [
    "--show-origin --get-all",
    "git config --show-origin --get-all core.hooksPath",
  ],
  ["--show-scope --get", "git config --show-scope --get core.hooksPath"],
  [
    "--type <t> --default <v> --get",
    "git config --type path --default none --get core.hooksPath",
  ],
  [
    "--type=<t> --default=<v>",
    "git config --type=path --default=none core.hooksPath",
  ],
  [
    "--default taking --get as its value, as git does",
    "git config --default --get core.hooksPath",
  ],
  [
    "-z --null --name-only --get-regexp",
    "git config -z --null --name-only --get-regexp core.hooksPath",
  ],
  ["--list", "git config --list --show-origin"],
  ["-l", "git config -l"],
  ["git config list", "git config list --global"],
  [
    "--list piped to grep for the name",
    "git config --list | grep core.hooksPath",
  ],
  ["behind git -C", `git -C ${clean} config --get core.hooksPath`],
  ["after a cd", "cd src && git config core.hooksPath"],
  ["with || after it", "git config core.hooksPath || echo none"],
  ["behind timeout", "timeout 5 git config --get core.hooksPath"],
];

// Catches: a read of the setting denied as if it changed it.
for (const [name, command] of READ) {
  test(`allows a read of core.hooksPath: ${name}`, () =>
    assert.equal(guard(command, clean).allowed, true, command));
}

/** Name, command. Each changes the setting, or could. */
const CHANGE: readonly (readonly [string, string])[] = [
  ["a value after the name", "git config core.hooksPath /dev/null"],
  ["an empty value after the name", 'git config core.hooksPath ""'],
  [
    "a quoted value that looks like a redirect",
    'git config core.hooksPath "2>/dev/null"',
  ],
  ["the name as its own value", "git config core.hooksPath core.hooksPath"],
  ["--global with a value", "git config --global core.hooksPath /dev/null"],
  [
    "--get after the name, which git takes as the value",
    "git config core.hooksPath --get",
  ],
  ["--show-origin after the name", "git config core.hooksPath --show-origin"],
  ["--global after the name", "git config core.hooksPath --global"],
  ["--add", "git config --add core.hooksPath /dev/null"],
  ["--replace-all", "git config --replace-all core.hooksPath /dev/null"],
  ["--unset", "git config --unset core.hooksPath"],
  ["--unset-all", "git config --unset-all core.hooksPath"],
  ["git config set", "git config set core.hooksPath /dev/null"],
  [
    "git config set --global",
    "git config set --global core.hooksPath /dev/null",
  ],
  ["git config unset", "git config unset core.hooksPath"],
  ["--rename-section", "git config --rename-section core.hooksPath other"],
  ["--remove-section", "git config --remove-section core.hooksPath"],
  [
    "git config rename-section",
    "git config rename-section core.hooksPath other",
  ],
  ["git config remove-section", "git config remove-section core.hooksPath"],
  ["git config edit", "git config edit core.hooksPath"],
  ["-e", "git config -e core.hooksPath"],
  ["--edit", "git config --edit core.hooksPath"],
  [
    "a value option that takes the name as its word, then the name and a value",
    "git config --file core.hooksPath core.hooksPath /dev/null",
  ],
  [
    "--default taking --get-urlmatch as its value, then the name and a value",
    "git config --default --get-urlmatch core.hooksPath /dev/null",
  ],
  ["behind git -C", `git -C ${clean} config core.hooksPath /dev/null`],
  ["behind env", "env X=1 git config core.hooksPath /dev/null"],
  [
    "after a read in the same command",
    "git config core.hooksPath; git config core.hooksPath /dev/null",
  ],
];

// Catches: a change of the setting let through because the command looks like a read.
for (const [name, command] of CHANGE) {
  test(`denies a change of core.hooksPath, with the same message: ${name}`, () => {
    const r = guard(command, clean);
    assert.equal(r.allowed, false, command);
    assert.ok(must(r.reason, "a reason").includes(CHANGING), r.reason);
  });
}

/** Name, command. Each may read, but guard can't be certain of it. */
const UNSURE: readonly (readonly [string, string])[] = [
  [
    "an option guard does not know: --bool",
    "git config --bool --get core.hooksPath",
  ],
  [
    "an option guard does not know: --includes",
    "git config --includes --get core.hooksPath",
  ],
  [
    "an option guard does not know: --blob",
    "git config --blob HEAD --get core.hooksPath",
  ],
  [
    "an option guard does not know: --fixed-value",
    "git config --fixed-value --get core.hooksPath",
  ],
  ["-- before the name", "git config -- core.hooksPath"],
  [
    "a second word after the name, even with --get",
    "git config --get core.hooksPath foo",
  ],
  [
    "a third word with --get-urlmatch",
    "git config --get-urlmatch core.hooksPath https://example.com more",
  ],
  [
    "an option after the name with git config get",
    "git config get core.hooksPath --show-origin",
  ],
  ["a variable in place of an option", "git config $MODE core.hooksPath"],
  [
    "a variable as the value of --file",
    'git config --file "$F" --get core.hooksPath',
  ],
  ["a command substitution", "git config `echo --get` core.hooksPath"],
  [
    "a glob as the value of --file",
    "git config --file *.cfg --get core.hooksPath",
  ],
  [
    "--file taking the name as its word, with no name after it",
    "git config --get --file core.hooksPath",
  ],
];

// Catches: a command guard can't read with certainty taken for a read.
for (const [name, command] of UNSURE) {
  test(`denies a git config of core.hooksPath that guard can't read with certainty: ${name}`, () => {
    const r = guard(command, clean);
    assert.equal(r.allowed, false, command);
    assert.ok(must(r.reason, "a reason").includes(CHANGING), r.reason);
  });
}

// Catches: a read form taking the -c rule out, so that a setting for one command goes through.
test("git -c core.hooksPath=<v> stays denied, also in front of a read", () => {
  const r = guard(
    "git -c core.hooksPath=/dev/null config --get core.hooksPath",
    clean
  );
  assert.equal(r.allowed, false);
  assert.match(
    must(r.reason, "a reason"),
    /Setting core\.hooksPath turns the git hooks off/u
  );
});

// --- git config that changes core.hooksPath without naming it ---
// Tried with git 2.56.1 in a scratch repo: git takes a long option cut short (--rem, --ed), short
// options in a group (-ze), and -f takes the rest of its group as the file (-fe reads the file e).
// rename-section of another section into core merges it into core. Options stop at the first word
// that is not one ('--get-regexp alias --edit' reads the value pattern --edit), but not at --.

const CORE =
  "git config --edit, and removing or renaming the core section, can change core.hooksPath";

/** Name, command. Each can change core.hooksPath without naming it. */
const CHANGES_CORE: readonly (readonly [string, string])[] = [
  ["--remove-section core", "git config --remove-section core"],
  ["--rename-section core <x>", "git config --rename-section core other"],
  [
    "--rename-section of another section into core",
    "git config --rename-section evil core",
  ],
  ["--edit", "git config --edit"],
  ["-e", "git config -e"],
  ["--global --edit", "git config --global --edit"],
  ["--file <f> --edit", "git config --file .git/config --edit"],
  ["--ed, --edit cut short", "git config --ed"],
  ["-ze, -e in a group", "git config -ze"],
  [
    "-ef<file>, -e before -f with its file attached",
    "git config -ef.git/config",
  ],
  ["--rem core, --remove-section cut short", "git config --rem core"],
  ["--ren core <x>, --rename-section cut short", "git config --ren core other"],
  [
    "--remove-section CORE, the name in capitals",
    "git config --remove-section CORE",
  ],
  [
    "--global --remove-section core",
    "git config --global --remove-section core",
  ],
  ["git config edit", "git config edit"],
  ["git config remove-section core", "git config remove-section core"],
  [
    "git config rename-section core <x>",
    "git config rename-section core other",
  ],
  ["behind git -C", `git -C ${clean} config --remove-section core`],
  ["behind sudo", "sudo git config -e"],
  ["--type <t> before --edit", "git config --type bool --edit"],
  ["-t <t> before -e", "git config -t bool -e"],
  [
    "--fi <f>, --file cut short, before --edit",
    "git config --fi .git/config --edit",
  ],
  ["-- before --edit, which git still reads as --edit", "git config -- --edit"],
];

// Catches: a git config that rewrites core.hooksPath let through because it does not name it.
for (const [name, command] of CHANGES_CORE) {
  test(`denies a git config that can change core.hooksPath without naming it: ${name}`, () => {
    const r = guard(command, clean);
    assert.equal(r.allowed, false, command);
    assert.ok(must(r.reason, "a reason").includes(CORE), r.reason);
  });
}

/** Name, command. None of them touches the core section. */
const LEAVES_CORE: readonly (readonly [string, string])[] = [
  ["--remove-section of another section", "git config --remove-section alias"],
  [
    "--rename-section of two other sections",
    "git config --rename-section alias aliases",
  ],
  ['a subsection of core, [core "x"]', "git config --remove-section core.x"],
  ["-fe, -f with the file e", "git config -fe --list"],
  ["a setting of core named in full", "git config core.autocrlf false"],
  ["a read of core.hooksPath", "git config --get core.hooksPath"],
  ["an editor set by name", "git config core.editor vim"],
  [
    "--edit as the value pattern of --get-regexp",
    "git config --get-regexp alias --edit",
  ],
  ["-e as a value after the name", "git config alias.x -e"],
  [
    "--edit as the new name of rename-section",
    "git config rename-section foo --edit",
  ],
  [
    "--remove-section as a value, with core as the name",
    "git config --get-regexp core --remove-section",
  ],
];

// Catches: the new rule denying an ordinary git config of another setting.
for (const [name, command] of LEAVES_CORE) {
  test(`allows a git config that leaves the core section alone: ${name}`, () =>
    assert.equal(guard(command, clean).allowed, true, command));
}
