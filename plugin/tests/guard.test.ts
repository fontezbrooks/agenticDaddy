import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { base, clean, dirty, guard } from "./guard-run.ts";
import { dispatch, gitRepo, git, must, tmp } from "./helpers.ts";

const trunk = gitRepo();

git(
  trunk,
  "symbolic-ref",
  "refs/remotes/origin/HEAD",
  "refs/remotes/origin/trunk"
);

const feature = gitRepo();

git(feature, "switch", "-q", "-c", "feat/x");

/** Name, command, folder, and what the reason must say. */
const DENY: readonly (readonly [string, string, string, RegExp])[] = [
  [
    "commit --no-verify",
    'git commit --no-verify -m "x"',
    clean,
    /--no-verify/u,
  ],
  ["commit -n", 'git commit -nm "x"', clean, /--no-verify/u],
  [
    "push --no-verify",
    "git push --no-verify origin feat/x",
    clean,
    /--no-verify/u,
  ],
  [
    "-c core.hooksPath=",
    'git -c core.hooksPath=/dev/null commit -m "x"',
    clean,
    /hooksPath/u,
  ],
  [
    "config core.hooksPath",
    "git config core.hooksPath /dev/null",
    clean,
    /hooksPath/u,
  ],
  ["push --force to main", "git push --force origin main", clean, /main/u],
  ["push -f to master", "git push -f origin master", clean, /master/u],
  [
    "push --force with no refspec while on main",
    "git push --force",
    clean,
    /main/u,
  ],
  [
    "push --force-with-lease to main",
    "git push --force-with-lease origin main",
    clean,
    /main/u,
  ],
  [
    "push +refspec to the remote default branch",
    "git push origin +trunk",
    trunk,
    /trunk/u,
  ],
  [
    "push +refspec with a destination",
    "git push origin +feat/x:main",
    clean,
    /main/u,
  ],
  [
    "push --force after another command",
    "npm test && git push --force origin main",
    clean,
    /main/u,
  ],
  [
    "reset --hard with a dirty tree",
    "git reset --hard HEAD~1",
    dirty,
    /uncommitted/u,
  ],
  ["clean -fd with a dirty tree", "git clean -fd", dirty, /uncommitted/u],
  [
    "checkout -- . with a dirty tree",
    "git checkout -- .",
    dirty,
    /uncommitted/u,
  ],
  ["rm -rf /", "rm -rf /", clean, /rm/u],
  ["rm -rf ~", "rm -rf ~", clean, /rm/u],
  ["rm -rf $HOME", "rm -rf $HOME", clean, /rm/u],
  ['rm -rf "$HOME/"', 'rm -rf "$HOME/"', clean, /rm/u],
  ["rm -fr ..", "rm -fr ..", clean, /rm/u],
  [
    "rm -r -f of a relative path that leaves the project",
    "rm -r -f ../../../../../../../../../../opt/thing",
    clean,
    /outside/u,
  ],
  [
    "rm -rf a path outside the project and temp folders",
    "rm -rf /usr/local/lib/thing",
    clean,
    /outside/u,
  ],
  [
    "rm -rf in a later segment",
    "cd src; rm -rf /usr/local/lib/thing",
    clean,
    /outside/u,
  ],
  [
    "commit message with Co-Authored-By: Claude",
    'git commit -m "feat: x\n\nCo-Authored-By: Claude <noreply@anthropic.com>"',
    clean,
    /attribution/u,
  ],
  [
    "commit message with Generated with Claude Code",
    'git commit -m "x" -m "Generated with Claude Code"',
    clean,
    /attribution/u,
  ],
  [
    "commit message with a robot trailer in a heredoc",
    "git commit -F - <<'EOF'\nfix: x\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\nEOF",
    clean,
    /attribution/u,
  ],
];

// Catches: each listed command getting through.
for (const [name, command, cwd, reason] of DENY) {
  test(`denies: ${name}`, () => {
    const r = guard(command, cwd);
    assert.equal(r.allowed, false);
    assert.match(must(r.reason, "a reason"), reason);
  });
}

/** Name, command, folder. */
const ALLOW: readonly (readonly [string, string, string])[] = [
  [
    "--force-with-lease to a feature branch",
    "git push --force-with-lease origin feat/x",
    clean,
  ],
  ["--force to a feature branch", "git push --force origin feat/x", clean],
  ["--force with no refspec while on a feature branch", "git push -f", feature],
  ["a plain push to main", "git push origin main", clean],
  ["reset --hard on a clean tree", "git reset --hard HEAD", clean],
  ["clean -fd on a clean tree", "git clean -fd", clean],
  ["rm -rf ./build inside the project", "rm -rf ./build", clean],
  [
    "rm -rf of a nested project path",
    "rm -rf src/generated node_modules",
    clean,
  ],
  ["rm -rf in the temp folder", "rm -rf /tmp/ad-scratch-1", clean],
  ["rm of one file", "rm ../notes.txt", clean],
  ["ls", "ls -la", clean],
  [
    "a commit with a normal message",
    'git commit -m "fix: handle the --no-verify flag in docs"',
    clean,
  ],
  [
    "a commit with an apostrophe in a heredoc",
    "git commit -F - <<'EOF'\nfix: don't crash\nEOF",
    clean,
  ],
  [
    "text that only mentions a denied command",
    'echo "never run git push --force origin main"',
    clean,
  ],
  ["grep for no-verify", 'grep -rn "no-verify" docs', clean],
];

// Catches: over-blocking normal work.
for (const [name, command, cwd] of ALLOW) {
  test(`allows: ${name}`, () =>
    assert.equal(guard(command, cwd).allowed, true));
}

// Catches: the dirty-tree and branch checks looking at the session's folder when git -C names another repo.
test("git -C <dir> is checked against that directory, not the session folder", () => {
  assert.equal(guard(`git -C ${dirty} reset --hard`, clean).allowed, false);
  assert.equal(guard(`git -C "${dirty}" clean -fd`, clean).allowed, false);
  assert.equal(guard(`git -C ${clean} reset --hard`, dirty).allowed, true);
  assert.equal(
    guard(`git -C ${clean} push --force`, feature).allowed,
    false,
    "the target repo is on main"
  );
  assert.equal(
    guard(`git -C ${feature} push --force`, clean).allowed,
    true,
    "the target repo is on a feature branch"
  );
  assert.equal(
    guard("git -C src reset --hard", dirty).allowed,
    false,
    "a relative path resolves against the session folder"
  );
});

// Catches: the checks looking at the session's folder after the command itself has changed directory.
test("a cd earlier in the command moves the folder the later checks look at", () => {
  assert.equal(guard(`cd ${dirty} && git reset --hard`, clean).allowed, false);
  assert.equal(guard(`cd "${dirty}"; git clean -fd`, clean).allowed, false);
  assert.equal(guard(`cd ${clean} && git reset --hard`, dirty).allowed, true);
  assert.equal(
    guard(`cd ${clean} && git push --force`, feature).allowed,
    false,
    "the target repo is on main"
  );
  assert.equal(
    guard("cd src && cd .. && git reset --hard", dirty).allowed,
    false,
    "relative cd steps add up"
  );
  // A delete is judged from where it runs, but "the project" stays the session's project.
  assert.match(
    must(guard("cd /usr/local/lib && rm -rf thing", clean).reason, "a reason"),
    /outside/u
  );
  assert.equal(guard("cd src && rm -rf generated", clean).allowed, true);
});

// Catches: a default branch with a slash in its name being cut down to its last part.
test("a remote default branch with a slash in its name is protected by its full name", () => {
  const own = gitRepo();
  git(
    own,
    "symbolic-ref",
    "refs/remotes/origin/HEAD",
    "refs/remotes/origin/release/stable"
  );
  assert.match(
    must(
      guard("git push --force origin release/stable", own).reason,
      "a reason"
    ),
    /release\/stable/u
  );
  assert.equal(
    guard("git push --force origin stable", own).allowed,
    true,
    "another branch that shares the last part"
  );
});

// Catches: "HEAD" being compared as a branch name, when it means the branch that is checked out.
test("a forced push of HEAD is judged by the branch HEAD is on", () => {
  assert.match(
    must(guard("git push --force origin HEAD", clean).reason, "a reason"),
    /main/u
  );
  assert.match(
    must(guard("git push -f origin @", clean).reason, "a reason"),
    /main/u
  );
  assert.equal(guard("git push --force origin HEAD", feature).allowed, true);
  assert.match(
    must(
      guard("git push --force origin HEAD:main", feature).reason,
      "a reason"
    ),
    /main/u
  );
});

// Catches: a linked worktree losing the default-branch protection, because its .git is a file.
test("the remote default branch is protected from a linked worktree too", () => {
  const own = gitRepo();
  git(
    own,
    "symbolic-ref",
    "refs/remotes/origin/HEAD",
    "refs/remotes/origin/release/stable"
  );
  const linked = path.join(tmp(), "linked");
  git(own, "worktree", "add", "-q", "-b", "feat/y", linked);
  assert.match(
    must(
      guard("git push --force origin release/stable", linked).reason,
      "a reason"
    ),
    /release\/stable/u
  );
  assert.equal(guard("git push --force origin feat/y", linked).allowed, true);
});

// Catches: a forced push of every branch through a wildcard, which includes main.
test("a forced push with a wildcard destination is denied", () => {
  assert.equal(
    guard("git push --force origin 'refs/heads/*:refs/heads/*'", feature)
      .allowed,
    false
  );
  assert.equal(
    guard("git push origin '+refs/heads/*:refs/heads/*'", feature).allowed,
    false
  );
  assert.equal(
    guard("git push origin 'refs/heads/*:refs/heads/*'", feature).allowed,
    true,
    "without force it is a normal push"
  );
  // --all, its alias --branches, and --mirror push every local branch.
  for (const flag of ["--all", "--branches", "--mirror"]) {
    assert.equal(
      guard(`git push --force ${flag} origin`, feature).allowed,
      false,
      flag
    );
  }
  // --mirror forces by itself: it makes the remote match, rewinding branches where needed.
  assert.equal(guard("git push --mirror origin", feature).allowed, false);
  assert.equal(
    guard("git push --all origin", feature).allowed,
    true,
    "--all without force is a normal push"
  );
  // ":" alone pushes every branch that exists on both sides, main included.
  assert.equal(guard("git push --force origin :", feature).allowed, false);
  assert.equal(guard("git push origin +:", feature).allowed, false);
});

// Catches: a cd that fails in the real shell still moving the folder the checks look at.
test("a cd to a folder that does not exist leaves the checks where they were", () => {
  assert.equal(
    guard("cd missing-directory; git reset --hard", dirty).allowed,
    false
  );
  assert.equal(
    guard("cd missing-directory; git reset --hard", clean).allowed,
    true
  );
});

// Catches: trusting a cd the shell may skip. When it is not certain the cd ran, both folders are checked.
test("a cd that may not run leaves the original folder in play", () => {
  assert.equal(
    guard(`false && cd ${clean}; git reset --hard`, dirty).allowed,
    false
  );
  assert.equal(
    guard(`true || cd ${clean} && git reset --hard`, dirty).allowed,
    false
  );
  assert.equal(
    guard(`cd ${clean}; git reset --hard`, dirty).allowed,
    false,
    "after ; the reset runs even if the cd failed"
  );
  assert.equal(
    guard(`cd ${clean} && git reset --hard`, dirty).allowed,
    true,
    "joined by &&, the reset runs only inside the new folder"
  );
});

// Catches: assuming a bare push goes to a branch named like the local one. With
// push.default=upstream, a feature branch that tracks origin/main pushes to main.
test("a bare forced push is judged by where git would push, not by the local branch name", () => {
  const remote = tmp();
  git(remote, "init", "-q", "--bare", "-b", "main", ".");
  const own = gitRepo();
  git(own, "remote", "add", "origin", remote);
  git(own, "push", "-q", "origin", "main");
  git(own, "switch", "-q", "-c", "feat/up", "--track", "origin/main");
  git(own, "config", "push.default", "upstream");
  assert.match(
    must(guard("git push --force", own).reason, "a reason"),
    /main/u
  );
  git(own, "config", "push.default", "current");
  assert.equal(
    guard("git push --force", own).allowed,
    true,
    "with push.default=current it goes to feat/up"
  );
});

// Catches: a retry-to-pass, which is what made GateGuard's gate pointless.
test("the same denied command retried is denied again", () => {
  const home = tmp();
  for (let i = 0; i < 3; i += 1) {
    assert.equal(
      guard("git commit --no-verify -m x", clean, {}, home).allowed,
      false
    );
  }
});

// Catches: the safety rule failing open on input it can't read.
test("unparseable input denies", () => {
  for (const input of [
    "{not json",
    "",
    JSON.stringify({ ...base, tool_input: {} }),
    JSON.stringify({ ...base, tool_input: { command: 42 } }),
  ]) {
    const r = dispatch("PreToolUse", input, tmp());
    assert.equal(
      JSON.parse(r.stdout).hookSpecificOutput.permissionDecision,
      "deny",
      input.slice(0, 20)
    );
  }
});

test("AGENTICDADDY_DISABLED=guard lets a denied command through", () => {
  assert.equal(
    guard("git commit --no-verify -m x", clean, {
      AGENTICDADDY_DISABLED: "guard",
    }).allowed,
    true
  );
  assert.equal(
    dispatch("PreToolUse", "{not json", tmp(), { AGENTICDADDY: "off" }).stdout,
    ""
  );
});

// Catches: the deny reason giving no way forward, so the model retries blind.
test("the reason says what to do instead", () => {
  assert.match(
    must(guard("git commit --no-verify -m x").reason, "a reason"),
    /fix what the hook reports/iu
  );
  assert.match(
    must(guard("git push --force origin main").reason, "a reason"),
    /feature branch/iu
  );
});

// Catches: the observe week blocking work beside ecc, or logging nothing to compare with GateGuard.
test("observe: guard on commit --no-verify prints nothing and logs one would-deny line", () => {
  const r = guard('git commit --no-verify -m "x"', clean, {
    AGENTICDADDY_PROFILE: "observe",
  });
  assert.equal(r.allowed, true);
  const lines = readFileSync(
    path.join(r.home, ".claude", "agenticdaddy", "observe.jsonl"),
    "utf-8"
  )
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(lines.length, 1);
  assert.deepEqual(
    [lines[0].rule, lines[0].would, lines[0].session],
    ["guard", "deny", base.session_id]
  );
  assert.match(lines[0].reason, /--no-verify/u);
  assert.match(lines[0].detail, /git commit --no-verify/u);
});

test("observe: an allowed command logs nothing", () => {
  const r = guard("ls", clean, { AGENTICDADDY_PROFILE: "observe" });
  assert.equal(
    existsSync(path.join(r.home, ".claude", "agenticdaddy", "observe.jsonl")),
    false
  );
});

test("outside observe, a deny writes no observe log", () => {
  const r = guard("git commit --no-verify -m x");
  assert.equal(
    existsSync(path.join(r.home, ".claude", "agenticdaddy", "observe.jsonl")),
    false
  );
});

// Catches: a secret beside a refused command kept in the log of observe.
test("observe: a secret in the command guard would refuse is masked in the log", () => {
  const r = guard(
    "API_TOKEN=correcthorse git push --no-verify --token batterystaple",
    clean,
    { AGENTICDADDY_PROFILE: "observe" }
  );
  const text = readFileSync(
    path.join(r.home, ".claude", "agenticdaddy", "observe.jsonl"),
    "utf-8"
  );
  assert.equal(
    JSON.parse(text).detail,
    "API_TOKEN=[masked] git push --no-verify --token [masked]"
  );
  assert.equal(/correcthorse|batterystaple/u.test(text), false);
});
