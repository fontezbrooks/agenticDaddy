// Tests for guard, part 2: a program in front that starts the command, and the options of sudo
// and command. Moved out of guard.test.ts, whole, to keep each file under 800 lines.
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { clean, dirty, guard } from "./guard-run.ts";
import { dispatch, gitRepo, tmp, write } from "./helpers.ts";

// --- a program in front that starts the command (timeout, env, nice, nohup, time, exec) ---
// xargs is not one of them: the words it adds come from standard input, which guard can't read.

// Each wrapped command, beside the bare command whose reason it must give.
/** Name, the wrapped command, the bare command. */
const WRAPPED_DENY: readonly (readonly [string, string, string])[] = [
  [
    "timeout 5",
    "timeout 5 git push --force origin main",
    "git push --force origin main",
  ],
  [
    "timeout -s KILL 5",
    "timeout -s KILL 5 git push -f origin main",
    "git push -f origin main",
  ],
  [
    "env X=1",
    "env X=1 git push --force origin main",
    "git push --force origin main",
  ],
  [
    "env -i",
    "env -i git push --force origin main",
    "git push --force origin main",
  ],
  [
    "timeout with long options and a value in the next word",
    "timeout --signal=KILL --kill-after 2 --preserve-status 5 git push --force origin main",
    "git push --force origin main",
  ],
  [
    "timeout with values attached to short options",
    "timeout -k5 -vsTERM 10s git push --force origin main",
    "git push --force origin main",
  ],
  [
    "timeout with the signal attached to -s",
    "timeout -sKILL 5 git push --force origin main",
    "git push --force origin main",
  ],
  [
    "timeout with an abbreviated long option",
    "timeout --sig KILL 5 git push --force origin main",
    "git push --force origin main",
  ],
  [
    "env with -u, --unset= and two assignments",
    "env -u HOME --unset=PATH X=1 Y=2 git push --force origin main",
    "git push --force origin main",
  ],
  [
    "env with - and --",
    "env - -- X=1 git push --force origin main",
    "git push --force origin main",
  ],
  [
    "env -S with the command in its string",
    'env -S "git push --force origin main"',
    "git push --force origin main",
  ],
  [
    "nice -n 10",
    "nice -n 10 git push --force origin main",
    "git push --force origin main",
  ],
  [
    "nice -5",
    "nice -5 git push --force origin main",
    "git push --force origin main",
  ],
  [
    "nohup",
    "nohup git push --force origin main",
    "git push --force origin main",
  ],
  ["time", "time git push --force origin main", "git push --force origin main"],
  [
    "time -p -o file",
    "time -p -o /tmp/ad-time.txt git push -f origin main",
    "git push -f origin main",
  ],
  ["exec", "exec git push --force origin main", "git push --force origin main"],
  [
    "exec -a name",
    "exec -a pusher git push --force origin main",
    "git push --force origin main",
  ],
  [
    "wrappers inside wrappers, with sudo and an assignment between",
    "nohup nice -n 5 timeout 30 sudo env X=1 git push --force origin main",
    "git push --force origin main",
  ],
  [
    "an assignment before a wrapper",
    "GIT_TRACE=1 timeout 5 git push --force origin main",
    "git push --force origin main",
  ],
  [
    "a wrapped push after another command",
    "npm test && timeout 60 git push --force origin main",
    "git push --force origin main",
  ],
  [
    "a wrapped commit --no-verify",
    'env X=1 git commit --no-verify -m "x"',
    'git commit --no-verify -m "x"',
  ],
  [
    "a wrapped commit with AI attribution",
    'timeout 60 git commit -m "x" -m "Generated with Claude Code"',
    'git commit -m "x" -m "Generated with Claude Code"',
  ],
  ["a wrapped rm -rf /", "timeout 5 rm -rf /", "rm -rf /"],
];

// Catches: guard reading the wrapper, or one of its options or values, as the command.
for (const [name, wrapped, bare] of WRAPPED_DENY) {
  test(`denies behind a wrapper: ${name}, with the reason of the bare command`, () => {
    const r = guard(wrapped);
    assert.equal(r.allowed, false);
    assert.equal(r.reason, guard(bare).reason);
  });
}

/** Name, command. */
const WRAPPED_ALLOW: readonly (readonly [string, string])[] = [
  ["timeout 5 git status", "timeout 5 git status"],
  ["env X=1 git status", "env X=1 git status"],
  ["timeout -s KILL 5 git status", "timeout -s KILL 5 git status"],
  ["env -i git status", "env -i git status"],
  ["nice -n 10 git status", "nice -n 10 git status"],
  ["nohup git status", "nohup git status"],
  ["time git status", "time git status"],
  ["exec git status", "exec git status"],
  [
    "a wrapped forced push to a feature branch",
    "timeout 5 git push --force origin feat/x",
  ],
  ["env alone, which prints the environment", "env"],
  ["env -i alone", "env -i"],
  ["timeout with no command", "timeout 5"],
  [
    "a wrapper word that is only an argument",
    "echo timeout 5 git push --force origin main",
  ],
];

// Catches: a wrapper skip that eats the command's own words, so normal work behind a wrapper is denied.
for (const [name, command] of WRAPPED_ALLOW) {
  test(`allows behind a wrapper: ${name}`, () =>
    assert.equal(guard(command).allowed, true));
}

// Catches: the dirty-tree check looking at the session folder when env -C names another one.
test("env -C <dir> is checked against that directory, like git -C", () => {
  assert.equal(guard(`env -C ${dirty} git reset --hard`, clean).allowed, false);
  assert.equal(
    guard(`env --chdir=${dirty} git clean -fd`, clean).allowed,
    false
  );
  assert.equal(guard(`env -C ${clean} git reset --hard`, dirty).allowed, true);
});

// Catches: a cd behind a wrapper moving the folder the later checks look at. It runs in a child
// process, so the shell stays where it was.
test("a cd behind a wrapper does not move the folder the later checks look at", () => {
  assert.equal(
    guard(`timeout 5 cd ${clean} && git reset --hard`, dirty).allowed,
    false
  );
  assert.equal(
    guard(`env cd ${clean} && git reset --hard`, dirty).allowed,
    false
  );
});

// Catches: the -C options of one env read as steps one after the other. env takes only the last,
// from the folder it starts in; a second env starts from where the first one moved to.
// Found on 44b98af by Codex (PR 46).
test("of several env -C in one env only the last counts, and nested envs move on from each other", () => {
  const start = tmp();
  const other = tmp();
  gitRepo(path.join(start, "repo"));
  gitRepo(path.join(other, "repo"));
  write(path.join(other, "repo", "scratch.txt"), "untracked\n");
  assert.equal(
    guard(`env -C ${other} -C repo git reset --hard`, start).allowed,
    true,
    "runs in start/repo, which is clean"
  );
  assert.equal(
    guard(`env -C ${start} --chdir=repo git reset --hard`, other).allowed,
    false,
    "runs in other/repo, which is dirty"
  );
  assert.equal(
    guard(`env -C ${other} env -C repo git reset --hard`, start).allowed,
    false,
    "the second env starts in other"
  );
});

// Catches: the words of env -S set apart, so the words after its string are read as options of env.
// env puts them where -S stood: what follows goes to the command, and an option inside the string
// is one of env's. Found on 19dc941 by Codex (PR 46).
test("env -S puts its words where it stood, so the words after it still reach the command", () => {
  const bare = guard("git push --force origin main").reason;
  assert.equal(guard("env -S 'git push' --force origin main").reason, bare);
  assert.equal(
    guard("env -S '-i X=1 git push' --force origin main").reason,
    bare
  );
  assert.equal(guard("env -S 'git reset' --hard", dirty).allowed, false);
  assert.equal(guard("env -S 'git reset' --hard", clean).allowed, true);
});

// --- the options of sudo and command ---
// sudo's options that take a value, from the man page of sudo 1.9.17p2 (macOS): -C -D -g -p -R -T
// -U -u and their long forms, --host, and -r and -t of a sudo built with SELinux. command takes -p,
// -v and -V, none with a value. Found by the guard worker of PR 46. Also -a and -c with their long
// forms, which a sudo built with BSD authentication or login classes has (sudo.ws man page).

// Each command, beside the bare command whose reason it must give.
/** Name, the wrapped command, the bare command. */
const SUDO_COMMAND_DENY: readonly (readonly [string, string, string])[] = [
  [
    "sudo -a x, the BSD authentication type",
    "sudo -a x git push --force origin main",
    "git push --force origin main",
  ],
  [
    "sudo -c cls, the BSD login class",
    "sudo -c cls git push -f origin main",
    "git push -f origin main",
  ],
  [
    "sudo -ax and -ccls, the values attached",
    "sudo -ax -ccls git push --force origin main",
    "git push --force origin main",
  ],
  [
    "sudo -Ec cls, -c last in a group",
    "sudo -Ec cls git push --force origin main",
    "git push --force origin main",
  ],
  [
    "sudo --auth-type and --login-class, the values in the next word",
    "sudo --auth-type x --login-class cls git push --force origin main",
    "git push --force origin main",
  ],
  [
    "sudo -u root",
    "sudo -u root git push --force origin main",
    "git push --force origin main",
  ],
  [
    "sudo -E -u root",
    "sudo -E -u root git push -f origin main",
    "git push -f origin main",
  ],
  [
    "sudo --user=root",
    "sudo --user=root git push --force origin main",
    "git push --force origin main",
  ],
  [
    "command -p",
    "command -p git push --force origin main",
    "git push --force origin main",
  ],
  [
    "sudo --user root, the value in the next word",
    "sudo --user root git push --force origin main",
    "git push --force origin main",
  ],
  [
    "sudo -uroot, the value attached",
    "sudo -uroot git push --force origin main",
    "git push --force origin main",
  ],
  [
    "sudo -Eu root, the option with the value last in a group",
    "sudo -Eu root git push --force origin main",
    "git push --force origin main",
  ],
  [
    "sudo with each short option that takes a value",
    "sudo -C 3 -g wheel -p pw -R / -r role -t type -T 60 -U bob -u root git push --force origin main",
    "git push --force origin main",
  ],
  [
    "sudo with each long option that takes a value",
    "sudo --close-from=3 --group wheel --prompt=pw --chroot / --role=role --type type --command-timeout=60 --other-user bob --host=box git push --force origin main",
    "git push --force origin main",
  ],
  [
    "sudo with an abbreviated long option",
    "sudo --us root git push --force origin main",
    "git push --force origin main",
  ],
  [
    "sudo with options that take no value",
    "sudo -A -B -b -E -H -i -k -N -n -P -S -s git push --force origin main",
    "git push --force origin main",
  ],
  [
    "sudo --preserve-env=list",
    "sudo --preserve-env=PATH,HOME git push --force origin main",
    "git push --force origin main",
  ],
  [
    "sudo -u root --",
    "sudo -u root -- git push --force origin main",
    "git push --force origin main",
  ],
  [
    "sudo -u root with an assignment after its options",
    "sudo -u root GIT_TRACE=1 git push --force origin main",
    "git push --force origin main",
  ],
  [
    "command -p behind sudo -u",
    "sudo -u root command -p git push --force origin main",
    "git push --force origin main",
  ],
  [
    "sudo -u behind timeout",
    "timeout 5 sudo -u root git push --force origin main",
    "git push --force origin main",
  ],
  [
    "sudo -g in the string of env -S",
    'env -S "sudo -g wheel git push --force origin main"',
    "git push --force origin main",
  ],
  [
    "an assignment and then an option in the string of env -S, read as before",
    "env -S 'X=1 -i git push' --force origin main",
    "git push --force origin main",
  ],
  [
    "sudo -u with a commit --no-verify",
    'sudo -u root git commit --no-verify -m "x"',
    'git commit --no-verify -m "x"',
  ],
  [
    "sudo -u with a commit with AI attribution",
    'sudo -u root git commit -m "x" -m "Generated with Claude Code"',
    'git commit -m "x" -m "Generated with Claude Code"',
  ],
  ["sudo -u root rm -rf /", "sudo -u root rm -rf /", "rm -rf /"],
];

// Catches: guard reading an option of sudo or command, or its value, as the command.
for (const [name, wrapped, bare] of SUDO_COMMAND_DENY) {
  test(`denies behind sudo or command: ${name}, with the reason of the bare command`, () => {
    const r = guard(wrapped);
    assert.equal(r.allowed, false);
    assert.equal(r.reason, guard(bare).reason);
  });
}

/** Name, command. */
const SUDO_COMMAND_ALLOW: readonly (readonly [string, string])[] = [
  ["sudo -u root git status", "sudo -u root git status"],
  ["sudo -a x git status", "sudo -a x git status"],
  [
    "sudo -c cls, to a feature branch",
    "sudo -c cls git push --force origin feat/x",
  ],
  ["command -p git status", "command -p git status"],
  ["command -v git", "command -v git"],
  ["command -V git", "command -V git"],
  [
    "command -v before a denied command, which only prints where its programs are",
    "command -v git push --force origin main",
  ],
  [
    "command -pv, the -v in a group",
    "command -pv git push --force origin main",
  ],
  [
    "sudo -u root, to a feature branch",
    "sudo -u root git push --force origin feat/x",
  ],
  ["sudo alone", "sudo"],
  ["sudo -u root with no command", "sudo -u root"],
  ["command alone", "command"],
];

// Catches: a skip that eats the command's own words, and command -v read as running its words.
for (const [name, command] of SUDO_COMMAND_ALLOW) {
  test(`allows behind sudo or command: ${name}`, () =>
    assert.equal(guard(command).allowed, true));
}

// Catches: a sudo option with which sudo runs no command (it lists, edits a file, prints or
// forgets) read as a flag, so the words after it are judged as a command that runs.
test("sudo options that run no command leave the words after them unjudged", () => {
  for (const option of [
    "-l",
    "--list",
    "-e",
    "--edit",
    "-v",
    "--validate",
    "-V",
    "--version",
    "-K",
    "--remove-timestamp",
    "-h",
    "--help",
    "-u root -l",
    "-nl",
  ]) {
    assert.equal(
      guard(`sudo ${option} git push --force origin main`).allowed,
      true,
      option
    );
  }
});

// Catches: sudo -D ignored, and sudo -C (the lowest file descriptor to close) read as a folder
// the way env -C is.
test("sudo -D <dir> is checked against that directory, and sudo -C is not a directory", () => {
  assert.equal(
    guard(`sudo -D ${dirty} git reset --hard`, clean).allowed,
    false
  );
  assert.equal(
    guard(`sudo --chdir=${dirty} git clean -fd`, clean).allowed,
    false
  );
  assert.equal(guard(`sudo -D ${clean} git reset --hard`, dirty).allowed, true);
  const outer = gitRepo();
  gitRepo(path.join(outer, "3"));
  assert.equal(
    guard("sudo -C 3 git reset --hard", outer).allowed,
    false,
    "runs in outer, which holds the untracked 3/"
  );
});

// --- rm -rf of a temp folder itself (K2 of the port spec's F17) ---

// Catches: the temp folders counted as places to delete inside, and also as places to delete
// whole: `rm -rf /tmp` takes every other program's files with it.
test("rm -rf of a temp folder itself is denied, and of a folder inside it is not", () => {
  for (const command of [
    "rm -rf /tmp",
    "rm -rf /tmp/",
    "rm -rf /private/tmp",
    "rm -fr /var/folders",
  ]) {
    const r = guard(command);
    assert.equal(r.allowed, false, command);
    assert.match(
      r.reason ?? "",
      /outside the project .* and the temp folders/u,
      command
    );
  }
  assert.equal(guard("rm -rf /tmp/ad-scratch-1").allowed, true);
  assert.equal(guard("rm -rf /private/tmp/ad-scratch-1/build").allowed, true);
});

// Catches: the same, reached by a cd first: the folder the shell stands in is the temp folder.
// Only /tmp, which every system has: a cd to a folder that is not there (/private/tmp on Linux)
// leaves the shell in the project, where rm -rf ./ is allowed.
test("a cd into a temp folder, then rm -rf of the temp folder itself, is denied", () => {
  for (const command of [
    "cd /tmp && rm -rf .",
    "cd /tmp && rm -rf ./",
    "cd /tmp; rm -rf /tmp",
  ]) {
    assert.equal(guard(command).allowed, false, command);
  }
  assert.equal(guard("cd /tmp && rm -rf ad-scratch-1").allowed, true);
});

// --- a second test for faults one test caught (F17 of the port spec) ---

// K3. Catches: a cd after || counted as certain, so the command after it is judged only in the
// folder the cd names, which the shell never enters when the command before || succeeds.
test("after a cd that follows ||, git clean is still judged in the folder before the cd", () => {
  assert.equal(
    guard(`git status || cd ${clean} && git clean -fd`, dirty).allowed,
    false,
    "git status succeeds, so the cd never runs and git clean runs in dirty"
  );
  assert.equal(
    guard(`git status && cd ${clean} && git clean -fd`, dirty).allowed,
    true,
    "joined by && the whole way, git clean runs only in clean"
  );
});

// K4. Catches: guard failing open on input that is JSON but not an event: it can't read a
// command out of it, so it can't say the command is safe.
test("JSON that is not an object, given to guard, is denied, and given to another rule prints nothing", () => {
  for (const input of ["null", "42", '"git push --force"', "true"]) {
    const r = dispatch("PreToolUse", input, tmp());
    assert.equal(r.status, 0, input);
    assert.equal(
      JSON.parse(r.stdout).hookSpecificOutput.permissionDecision,
      "deny",
      input
    );
    const other = dispatch(["PostToolUse", "edits"], input, tmp());
    assert.deepEqual([other.status, other.stdout], [0, ""], input);
  }
});

// --- a program named by its path ---
// /usr/bin/git and ./git run git: guard reads the part of the first word after its last slash.

// Each command, beside the bare command whose reason it must give.
/** Name, the command with a path, the bare command. */
const PATH_DENY: readonly (readonly [string, string, string])[] = [
  [
    "/usr/bin/git",
    "/usr/bin/git push --force origin main",
    "git push --force origin main",
  ],
  ["./git", "./git push --force origin main", "git push --force origin main"],
  [
    "/usr/bin/timeout",
    "/usr/bin/timeout 5 git push --force origin main",
    "git push --force origin main",
  ],
  [
    "/usr/bin/sudo",
    "/usr/bin/sudo git push -f origin main",
    "git push -f origin main",
  ],
  [
    "/usr/bin/env with an assignment, before /usr/local/bin/git",
    "/usr/bin/env X=1 /usr/local/bin/git push --force origin main",
    "git push --force origin main",
  ],
  ["/bin/rm", "/bin/rm -rf /", "rm -rf /"],
  [
    "a commit that skips its hooks",
    '/usr/bin/git commit --no-verify -m "x"',
    'git commit --no-verify -m "x"',
  ],
  [
    "a commit with AI attribution",
    '/usr/bin/git commit -m "x" -m "Generated with Claude Code"',
    'git commit -m "x" -m "Generated with Claude Code"',
  ],
];

// Catches: guard comparing the whole first word with git, rm or a wrapper, so a path gets past it.
for (const [name, withPath, bare] of PATH_DENY) {
  test(`denies a program named by its path: ${name}, with the reason of the bare command`, () => {
    const r = guard(withPath);
    assert.equal(r.allowed, false, withPath);
    assert.equal(r.reason, guard(bare).reason);
  });
}

// Catches: env -C of a path-named env not read as a folder to check.
test("/usr/bin/env -C <dir> /usr/bin/git reset --hard is checked in that directory", () => {
  assert.equal(
    guard(`/usr/bin/env -C ${dirty} /usr/bin/git reset --hard`, clean).allowed,
    false
  );
  assert.equal(
    guard(`/usr/bin/env -C ${clean} /usr/bin/git reset --hard`, dirty).allowed,
    true
  );
});

/** Name, command. */
const PATH_ALLOW: readonly (readonly [string, string])[] = [
  ["/usr/bin/git status", "/usr/bin/git status"],
  [
    "/usr/bin/timeout 5 git push to a feature branch",
    "/usr/bin/timeout 5 git push --force origin feat/x",
  ],
  [
    "/usr/bin/sudo -l, which runs nothing",
    "/usr/bin/sudo -l git push --force origin main",
  ],
  ["git/, a folder and no program", "git/ push --force origin main"],
];

// Catches: a path read so that the rules of a wrapper or of git no longer hold for it.
for (const [name, command] of PATH_ALLOW) {
  test(`allows a program named by its path: ${name}`, () =>
    assert.equal(guard(command).allowed, true, command));
}
