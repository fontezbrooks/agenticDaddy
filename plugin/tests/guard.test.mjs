import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import { dispatch, fixture, gitRepo, git, tmp, write } from './helpers.mjs';

const base = fixture('PreToolUse/bash.json');
const clean = gitRepo();
const dirty = gitRepo();
write(join(dirty, 'src', 'a.ts'), 'export const a = 2;\n');
write(join(dirty, 'scratch.txt'), 'untracked\n');
const trunk = gitRepo();
git(trunk, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
const feature = gitRepo();
git(feature, 'switch', '-q', '-c', 'feat/x');

function guard(command, cwd = clean, extra = {}, home = tmp()) {
  const r = dispatch('PreToolUse', { ...base, cwd, tool_input: { command, description: 'test' } }, home, extra);
  assert.equal(r.status, 0, r.stderr);
  if (r.stdout === '') return { allowed: true, home };
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, 'PreToolUse');
  assert.equal(out.permissionDecision, 'deny', 'guard never uses ask');
  return { allowed: false, reason: out.permissionDecisionReason, home };
}

const DENY = [
  ['commit --no-verify', 'git commit --no-verify -m "x"', clean, /--no-verify/],
  ['commit -n', 'git commit -nm "x"', clean, /--no-verify/],
  ['push --no-verify', 'git push --no-verify origin feat/x', clean, /--no-verify/],
  ['-c core.hooksPath=', 'git -c core.hooksPath=/dev/null commit -m "x"', clean, /hooksPath/],
  ['config core.hooksPath', 'git config core.hooksPath /dev/null', clean, /hooksPath/],
  ['push --force to main', 'git push --force origin main', clean, /main/],
  ['push -f to master', 'git push -f origin master', clean, /master/],
  ['push --force with no refspec while on main', 'git push --force', clean, /main/],
  ['push --force-with-lease to main', 'git push --force-with-lease origin main', clean, /main/],
  ['push +refspec to the remote default branch', 'git push origin +trunk', trunk, /trunk/],
  ['push +refspec with a destination', 'git push origin +feat/x:main', clean, /main/],
  ['push --force after another command', 'npm test && git push --force origin main', clean, /main/],
  ['reset --hard with a dirty tree', 'git reset --hard HEAD~1', dirty, /uncommitted/],
  ['clean -fd with a dirty tree', 'git clean -fd', dirty, /uncommitted/],
  ['checkout -- . with a dirty tree', 'git checkout -- .', dirty, /uncommitted/],
  ['rm -rf /', 'rm -rf /', clean, /rm/],
  ['rm -rf ~', 'rm -rf ~', clean, /rm/],
  ['rm -rf $HOME', 'rm -rf $HOME', clean, /rm/],
  ['rm -rf "$HOME/"', 'rm -rf "$HOME/"', clean, /rm/],
  ['rm -fr ..', 'rm -fr ..', clean, /rm/],
  ['rm -r -f of a relative path that leaves the project', 'rm -r -f ../../../../../../../../../../opt/thing', clean, /outside/],
  ['rm -rf a path outside the project and temp folders', 'rm -rf /usr/local/lib/thing', clean, /outside/],
  ['rm -rf in a later segment', 'cd src; rm -rf /usr/local/lib/thing', clean, /outside/],
  ['commit message with Co-Authored-By: Claude', 'git commit -m "feat: x\n\nCo-Authored-By: Claude <noreply@anthropic.com>"', clean, /attribution/],
  ['commit message with Generated with Claude Code', 'git commit -m "x" -m "Generated with Claude Code"', clean, /attribution/],
  ['commit message with a robot trailer in a heredoc', 'git commit -F - <<\'EOF\'\nfix: x\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\nEOF', clean, /attribution/],
];

// Catches: each listed command getting through.
for (const [name, command, cwd, reason] of DENY) {
  test(`denies: ${name}`, () => {
    const r = guard(command, cwd);
    assert.equal(r.allowed, false);
    assert.match(r.reason, reason);
  });
}

const ALLOW = [
  ['--force-with-lease to a feature branch', 'git push --force-with-lease origin feat/x', clean],
  ['--force to a feature branch', 'git push --force origin feat/x', clean],
  ['--force with no refspec while on a feature branch', 'git push -f', feature],
  ['a plain push to main', 'git push origin main', clean],
  ['reset --hard on a clean tree', 'git reset --hard HEAD', clean],
  ['clean -fd on a clean tree', 'git clean -fd', clean],
  ['rm -rf ./build inside the project', 'rm -rf ./build', clean],
  ['rm -rf of a nested project path', 'rm -rf src/generated node_modules', clean],
  ['rm -rf in the temp folder', 'rm -rf /tmp/ad-scratch-1', clean],
  ['rm of one file', 'rm ../notes.txt', clean],
  ['ls', 'ls -la', clean],
  ['a commit with a normal message', 'git commit -m "fix: handle the --no-verify flag in docs"', clean],
  ['a commit with an apostrophe in a heredoc', 'git commit -F - <<\'EOF\'\nfix: don\'t crash\nEOF', clean],
  ['text that only mentions a denied command', 'echo "never run git push --force origin main"', clean],
  ['grep for no-verify', 'grep -rn "no-verify" docs', clean],
];

// Catches: over-blocking normal work.
for (const [name, command, cwd] of ALLOW) {
  test(`allows: ${name}`, () => assert.equal(guard(command, cwd).allowed, true));
}

// Catches: the dirty-tree and branch checks looking at the session's folder when git -C names another repo.
test('git -C <dir> is checked against that directory, not the session folder', () => {
  assert.equal(guard(`git -C ${dirty} reset --hard`, clean).allowed, false);
  assert.equal(guard(`git -C "${dirty}" clean -fd`, clean).allowed, false);
  assert.equal(guard(`git -C ${clean} reset --hard`, dirty).allowed, true);
  assert.equal(guard(`git -C ${clean} push --force`, feature).allowed, false, 'the target repo is on main');
  assert.equal(guard(`git -C ${feature} push --force`, clean).allowed, true, 'the target repo is on a feature branch');
  assert.equal(guard('git -C src reset --hard', dirty).allowed, false, 'a relative path resolves against the session folder');
});

// Catches: the checks looking at the session's folder after the command itself has changed directory.
test('a cd earlier in the command moves the folder the later checks look at', () => {
  assert.equal(guard(`cd ${dirty} && git reset --hard`, clean).allowed, false);
  assert.equal(guard(`cd "${dirty}"; git clean -fd`, clean).allowed, false);
  assert.equal(guard(`cd ${clean} && git reset --hard`, dirty).allowed, true);
  assert.equal(guard(`cd ${clean} && git push --force`, feature).allowed, false, 'the target repo is on main');
  assert.equal(guard('cd src && cd .. && git reset --hard', dirty).allowed, false, 'relative cd steps add up');
  // A delete is judged from where it runs, but "the project" stays the session's project.
  assert.match(guard('cd /usr/local/lib && rm -rf thing', clean).reason, /outside/);
  assert.equal(guard('cd src && rm -rf generated', clean).allowed, true);
});

// Catches: a default branch with a slash in its name being cut down to its last part.
test('a remote default branch with a slash in its name is protected by its full name', () => {
  const own = gitRepo();
  git(own, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/release/stable');
  assert.match(guard('git push --force origin release/stable', own).reason, /release\/stable/);
  assert.equal(guard('git push --force origin stable', own).allowed, true, 'another branch that shares the last part');
});

// Catches: "HEAD" being compared as a branch name, when it means the branch that is checked out.
test('a forced push of HEAD is judged by the branch HEAD is on', () => {
  assert.match(guard('git push --force origin HEAD', clean).reason, /main/);
  assert.match(guard('git push -f origin @', clean).reason, /main/);
  assert.equal(guard('git push --force origin HEAD', feature).allowed, true);
  assert.match(guard('git push --force origin HEAD:main', feature).reason, /main/);
});

// Catches: a linked worktree losing the default-branch protection, because its .git is a file.
test('the remote default branch is protected from a linked worktree too', () => {
  const own = gitRepo();
  git(own, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/release/stable');
  const linked = join(tmp(), 'linked');
  git(own, 'worktree', 'add', '-q', '-b', 'feat/y', linked);
  assert.match(guard('git push --force origin release/stable', linked).reason, /release\/stable/);
  assert.equal(guard('git push --force origin feat/y', linked).allowed, true);
});

// Catches: a forced push of every branch through a wildcard, which includes main.
test('a forced push with a wildcard destination is denied', () => {
  assert.equal(guard("git push --force origin 'refs/heads/*:refs/heads/*'", feature).allowed, false);
  assert.equal(guard("git push origin '+refs/heads/*:refs/heads/*'", feature).allowed, false);
  assert.equal(guard("git push origin 'refs/heads/*:refs/heads/*'", feature).allowed, true, 'without force it is a normal push');
  // --all, its alias --branches, and --mirror push every local branch.
  for (const flag of ['--all', '--branches', '--mirror']) assert.equal(guard(`git push --force ${flag} origin`, feature).allowed, false, flag);
  // --mirror forces by itself: it makes the remote match, rewinding branches where needed.
  assert.equal(guard('git push --mirror origin', feature).allowed, false);
  assert.equal(guard('git push --all origin', feature).allowed, true, '--all without force is a normal push');
  // ":" alone pushes every branch that exists on both sides, main included.
  assert.equal(guard('git push --force origin :', feature).allowed, false);
  assert.equal(guard('git push origin +:', feature).allowed, false);
});

// Catches: a cd that fails in the real shell still moving the folder the checks look at.
test('a cd to a folder that does not exist leaves the checks where they were', () => {
  assert.equal(guard('cd missing-directory; git reset --hard', dirty).allowed, false);
  assert.equal(guard('cd missing-directory; git reset --hard', clean).allowed, true);
});

// Catches: trusting a cd the shell may skip. When it is not certain the cd ran, both folders are checked.
test('a cd that may not run leaves the original folder in play', () => {
  assert.equal(guard(`false && cd ${clean}; git reset --hard`, dirty).allowed, false);
  assert.equal(guard(`true || cd ${clean} && git reset --hard`, dirty).allowed, false);
  assert.equal(guard(`cd ${clean}; git reset --hard`, dirty).allowed, false, 'after ; the reset runs even if the cd failed');
  assert.equal(guard(`cd ${clean} && git reset --hard`, dirty).allowed, true, 'joined by &&, the reset runs only inside the new folder');
});

// Catches: assuming a bare push goes to a branch named like the local one. With
// push.default=upstream, a feature branch that tracks origin/main pushes to main.
test('a bare forced push is judged by where git would push, not by the local branch name', () => {
  const remote = tmp();
  git(remote, 'init', '-q', '--bare', '-b', 'main', '.');
  const own = gitRepo();
  git(own, 'remote', 'add', 'origin', remote);
  git(own, 'push', '-q', 'origin', 'main');
  git(own, 'switch', '-q', '-c', 'feat/up', '--track', 'origin/main');
  git(own, 'config', 'push.default', 'upstream');
  assert.match(guard('git push --force', own).reason, /main/);
  git(own, 'config', 'push.default', 'current');
  assert.equal(guard('git push --force', own).allowed, true, 'with push.default=current it goes to feat/up');
});

// Catches: a retry-to-pass, which is what made GateGuard's gate pointless.
test('the same denied command retried is denied again', () => {
  const home = tmp();
  for (let i = 0; i < 3; i++) assert.equal(guard('git commit --no-verify -m x', clean, {}, home).allowed, false);
});

// Catches: the safety rule failing open on input it can't read.
test('unparseable input denies', () => {
  for (const input of ['{not json', '', JSON.stringify({ ...base, tool_input: {} }), JSON.stringify({ ...base, tool_input: { command: 42 } })]) {
    const r = dispatch('PreToolUse', input, tmp());
    assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny', input.slice(0, 20));
  }
});

test('AGENTICDADDY_DISABLED=guard lets a denied command through', () => {
  assert.equal(guard('git commit --no-verify -m x', clean, { AGENTICDADDY_DISABLED: 'guard' }).allowed, true);
  assert.equal(dispatch('PreToolUse', '{not json', tmp(), { AGENTICDADDY: 'off' }).stdout, '');
});

// Catches: the deny reason giving no way forward, so the model retries blind.
test('the reason says what to do instead', () => {
  assert.match(guard('git commit --no-verify -m x').reason, /fix what the hook reports/i);
  assert.match(guard('git push --force origin main').reason, /feature branch/i);
});

// Catches: the observe week blocking work beside ecc, or logging nothing to compare with GateGuard.
test('observe: guard on commit --no-verify prints nothing and logs one would-deny line', () => {
  const r = guard('git commit --no-verify -m "x"', clean, { AGENTICDADDY_PROFILE: 'observe' });
  assert.equal(r.allowed, true);
  const lines = readFileSync(join(r.home, '.claude', 'agenticdaddy', 'observe.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(lines.length, 1);
  assert.deepEqual([lines[0].rule, lines[0].would, lines[0].session], ['guard', 'deny', base.session_id]);
  assert.match(lines[0].reason, /--no-verify/);
  assert.match(lines[0].detail, /git commit --no-verify/);
});

test('observe: an allowed command logs nothing', () => {
  const r = guard('ls', clean, { AGENTICDADDY_PROFILE: 'observe' });
  assert.equal(existsSync(join(r.home, '.claude', 'agenticdaddy', 'observe.jsonl')), false);
});

test('outside observe, a deny writes no observe log', () => {
  const r = guard('git commit --no-verify -m x');
  assert.equal(existsSync(join(r.home, '.claude', 'agenticdaddy', 'observe.jsonl')), false);
});

// Catches: a secret beside a refused command kept in the log of observe.
test('observe: a secret in the command guard would refuse is masked in the log', () => {
  const r = guard('API_TOKEN=correcthorse git push --no-verify --token batterystaple', clean, { AGENTICDADDY_PROFILE: 'observe' });
  const text = readFileSync(join(r.home, '.claude', 'agenticdaddy', 'observe.jsonl'), 'utf8');
  assert.equal(JSON.parse(text).detail, 'API_TOKEN=[masked] git push --no-verify --token [masked]');
  assert.equal(/correcthorse|batterystaple/.test(text), false);
});

// --- a program in front that starts the command (timeout, env, nice, nohup, time, exec) ---
// xargs is not one of them: the words it adds come from standard input, which guard can't read.

// Each wrapped command, beside the bare command whose reason it must give.
const WRAPPED_DENY = [
  ['timeout 5', 'timeout 5 git push --force origin main', 'git push --force origin main'],
  ['timeout -s KILL 5', 'timeout -s KILL 5 git push -f origin main', 'git push -f origin main'],
  ['env X=1', 'env X=1 git push --force origin main', 'git push --force origin main'],
  ['env -i', 'env -i git push --force origin main', 'git push --force origin main'],
  ['timeout with long options and a value in the next word', 'timeout --signal=KILL --kill-after 2 --preserve-status 5 git push --force origin main', 'git push --force origin main'],
  ['timeout with values attached to short options', 'timeout -k5 -vsTERM 10s git push --force origin main', 'git push --force origin main'],
  ['timeout with the signal attached to -s', 'timeout -sKILL 5 git push --force origin main', 'git push --force origin main'],
  ['timeout with an abbreviated long option', 'timeout --sig KILL 5 git push --force origin main', 'git push --force origin main'],
  ['env with -u, --unset= and two assignments', 'env -u HOME --unset=PATH X=1 Y=2 git push --force origin main', 'git push --force origin main'],
  ['env with - and --', 'env - -- X=1 git push --force origin main', 'git push --force origin main'],
  ['env -S with the command in its string', 'env -S "git push --force origin main"', 'git push --force origin main'],
  ['nice -n 10', 'nice -n 10 git push --force origin main', 'git push --force origin main'],
  ['nice -5', 'nice -5 git push --force origin main', 'git push --force origin main'],
  ['nohup', 'nohup git push --force origin main', 'git push --force origin main'],
  ['time', 'time git push --force origin main', 'git push --force origin main'],
  ['time -p -o file', 'time -p -o /tmp/ad-time.txt git push -f origin main', 'git push -f origin main'],
  ['exec', 'exec git push --force origin main', 'git push --force origin main'],
  ['exec -a name', 'exec -a pusher git push --force origin main', 'git push --force origin main'],
  ['wrappers inside wrappers, with sudo and an assignment between', 'nohup nice -n 5 timeout 30 sudo env X=1 git push --force origin main', 'git push --force origin main'],
  ['an assignment before a wrapper', 'GIT_TRACE=1 timeout 5 git push --force origin main', 'git push --force origin main'],
  ['a wrapped push after another command', 'npm test && timeout 60 git push --force origin main', 'git push --force origin main'],
  ['a wrapped commit --no-verify', 'env X=1 git commit --no-verify -m "x"', 'git commit --no-verify -m "x"'],
  ['a wrapped commit with AI attribution', 'timeout 60 git commit -m "x" -m "Generated with Claude Code"', 'git commit -m "x" -m "Generated with Claude Code"'],
  ['a wrapped rm -rf /', 'timeout 5 rm -rf /', 'rm -rf /'],
];

// Catches: guard reading the wrapper, or one of its options or values, as the command.
for (const [name, wrapped, bare] of WRAPPED_DENY) {
  test(`denies behind a wrapper: ${name}, with the reason of the bare command`, () => {
    const r = guard(wrapped);
    assert.equal(r.allowed, false);
    assert.equal(r.reason, guard(bare).reason);
  });
}

const WRAPPED_ALLOW = [
  ['timeout 5 git status', 'timeout 5 git status'],
  ['env X=1 git status', 'env X=1 git status'],
  ['timeout -s KILL 5 git status', 'timeout -s KILL 5 git status'],
  ['env -i git status', 'env -i git status'],
  ['nice -n 10 git status', 'nice -n 10 git status'],
  ['nohup git status', 'nohup git status'],
  ['time git status', 'time git status'],
  ['exec git status', 'exec git status'],
  ['a wrapped forced push to a feature branch', 'timeout 5 git push --force origin feat/x'],
  ['env alone, which prints the environment', 'env'],
  ['env -i alone', 'env -i'],
  ['timeout with no command', 'timeout 5'],
  ['a wrapper word that is only an argument', 'echo timeout 5 git push --force origin main'],
];

// Catches: a wrapper skip that eats the command's own words, so normal work behind a wrapper is denied.
for (const [name, command] of WRAPPED_ALLOW) {
  test(`allows behind a wrapper: ${name}`, () => assert.equal(guard(command).allowed, true));
}

// Catches: the dirty-tree check looking at the session folder when env -C names another one.
test('env -C <dir> is checked against that directory, like git -C', () => {
  assert.equal(guard(`env -C ${dirty} git reset --hard`, clean).allowed, false);
  assert.equal(guard(`env --chdir=${dirty} git clean -fd`, clean).allowed, false);
  assert.equal(guard(`env -C ${clean} git reset --hard`, dirty).allowed, true);
});

// Catches: a cd behind a wrapper moving the folder the later checks look at. It runs in a child
// process, so the shell stays where it was.
test('a cd behind a wrapper does not move the folder the later checks look at', () => {
  assert.equal(guard(`timeout 5 cd ${clean} && git reset --hard`, dirty).allowed, false);
  assert.equal(guard(`env cd ${clean} && git reset --hard`, dirty).allowed, false);
});

// Catches: the -C options of one env read as steps one after the other. env takes only the last,
// from the folder it starts in; a second env starts from where the first one moved to.
// Found on 44b98af by Codex (PR 46).
test('of several env -C in one env only the last counts, and nested envs move on from each other', () => {
  const start = tmp();
  const other = tmp();
  gitRepo(join(start, 'repo'));
  gitRepo(join(other, 'repo'));
  write(join(other, 'repo', 'scratch.txt'), 'untracked\n');
  assert.equal(guard(`env -C ${other} -C repo git reset --hard`, start).allowed, true, 'runs in start/repo, which is clean');
  assert.equal(guard(`env -C ${start} --chdir=repo git reset --hard`, other).allowed, false, 'runs in other/repo, which is dirty');
  assert.equal(guard(`env -C ${other} env -C repo git reset --hard`, start).allowed, false, 'the second env starts in other');
});

// Catches: the words of env -S set apart, so the words after its string are read as options of env.
// env puts them where -S stood: what follows goes to the command, and an option inside the string
// is one of env's. Found on 19dc941 by Codex (PR 46).
test('env -S puts its words where it stood, so the words after it still reach the command', () => {
  const bare = guard('git push --force origin main').reason;
  assert.equal(guard("env -S 'git push' --force origin main").reason, bare);
  assert.equal(guard("env -S '-i X=1 git push' --force origin main").reason, bare);
  assert.equal(guard("env -S 'git reset' --hard", dirty).allowed, false);
  assert.equal(guard("env -S 'git reset' --hard", clean).allowed, true);
});

// --- the options of sudo and command ---
// sudo's options that take a value, from the man page of sudo 1.9.17p2 (macOS): -C -D -g -p -R -T
// -U -u and their long forms, --host, and -r and -t of a sudo built with SELinux. command takes -p,
// -v and -V, none with a value. Found by the guard worker of PR 46.

// Each command, beside the bare command whose reason it must give.
const SUDO_COMMAND_DENY = [
  ['sudo -u root', 'sudo -u root git push --force origin main', 'git push --force origin main'],
  ['sudo -E -u root', 'sudo -E -u root git push -f origin main', 'git push -f origin main'],
  ['sudo --user=root', 'sudo --user=root git push --force origin main', 'git push --force origin main'],
  ['command -p', 'command -p git push --force origin main', 'git push --force origin main'],
  ['sudo --user root, the value in the next word', 'sudo --user root git push --force origin main', 'git push --force origin main'],
  ['sudo -uroot, the value attached', 'sudo -uroot git push --force origin main', 'git push --force origin main'],
  ['sudo -Eu root, the option with the value last in a group', 'sudo -Eu root git push --force origin main', 'git push --force origin main'],
  ['sudo with each short option that takes a value', 'sudo -C 3 -g wheel -p pw -R / -r role -t type -T 60 -U bob -u root git push --force origin main', 'git push --force origin main'],
  ['sudo with each long option that takes a value', 'sudo --close-from=3 --group wheel --prompt=pw --chroot / --role=role --type type --command-timeout=60 --other-user bob --host=box git push --force origin main', 'git push --force origin main'],
  ['sudo with an abbreviated long option', 'sudo --us root git push --force origin main', 'git push --force origin main'],
  ['sudo with options that take no value', 'sudo -A -B -b -E -H -i -k -N -n -P -S -s git push --force origin main', 'git push --force origin main'],
  ['sudo --preserve-env=list', 'sudo --preserve-env=PATH,HOME git push --force origin main', 'git push --force origin main'],
  ['sudo -u root --', 'sudo -u root -- git push --force origin main', 'git push --force origin main'],
  ['sudo -u root with an assignment after its options', 'sudo -u root GIT_TRACE=1 git push --force origin main', 'git push --force origin main'],
  ['command -p behind sudo -u', 'sudo -u root command -p git push --force origin main', 'git push --force origin main'],
  ['sudo -u behind timeout', 'timeout 5 sudo -u root git push --force origin main', 'git push --force origin main'],
  ['sudo -g in the string of env -S', 'env -S "sudo -g wheel git push --force origin main"', 'git push --force origin main'],
  ['an assignment and then an option in the string of env -S, read as before', "env -S 'X=1 -i git push' --force origin main", 'git push --force origin main'],
  ['sudo -u with a commit --no-verify', 'sudo -u root git commit --no-verify -m "x"', 'git commit --no-verify -m "x"'],
  ['sudo -u with a commit with AI attribution', 'sudo -u root git commit -m "x" -m "Generated with Claude Code"', 'git commit -m "x" -m "Generated with Claude Code"'],
  ['sudo -u root rm -rf /', 'sudo -u root rm -rf /', 'rm -rf /'],
];

// Catches: guard reading an option of sudo or command, or its value, as the command.
for (const [name, wrapped, bare] of SUDO_COMMAND_DENY) {
  test(`denies behind sudo or command: ${name}, with the reason of the bare command`, () => {
    const r = guard(wrapped);
    assert.equal(r.allowed, false);
    assert.equal(r.reason, guard(bare).reason);
  });
}

const SUDO_COMMAND_ALLOW = [
  ['sudo -u root git status', 'sudo -u root git status'],
  ['command -p git status', 'command -p git status'],
  ['command -v git', 'command -v git'],
  ['command -V git', 'command -V git'],
  ['command -v before a denied command, which only prints where its programs are', 'command -v git push --force origin main'],
  ['command -pv, the -v in a group', 'command -pv git push --force origin main'],
  ['sudo -u root, to a feature branch', 'sudo -u root git push --force origin feat/x'],
  ['sudo alone', 'sudo'],
  ['sudo -u root with no command', 'sudo -u root'],
  ['command alone', 'command'],
];

// Catches: a skip that eats the command's own words, and command -v read as running its words.
for (const [name, command] of SUDO_COMMAND_ALLOW) {
  test(`allows behind sudo or command: ${name}`, () => assert.equal(guard(command).allowed, true));
}

// Catches: a sudo option with which sudo runs no command (it lists, edits a file, prints or
// forgets) read as a flag, so the words after it are judged as a command that runs.
test('sudo options that run no command leave the words after them unjudged', () => {
  for (const option of ['-l', '--list', '-e', '--edit', '-v', '--validate', '-V', '--version', '-K', '--remove-timestamp', '-h', '--help', '-u root -l', '-nl']) {
    assert.equal(guard(`sudo ${option} git push --force origin main`).allowed, true, option);
  }
});

// Catches: sudo -D ignored, and sudo -C (the lowest file descriptor to close) read as a folder
// the way env -C is.
test('sudo -D <dir> is checked against that directory, and sudo -C is not a directory', () => {
  assert.equal(guard(`sudo -D ${dirty} git reset --hard`, clean).allowed, false);
  assert.equal(guard(`sudo --chdir=${dirty} git clean -fd`, clean).allowed, false);
  assert.equal(guard(`sudo -D ${clean} git reset --hard`, dirty).allowed, true);
  const outer = gitRepo();
  gitRepo(join(outer, '3'));
  assert.equal(guard('sudo -C 3 git reset --hard', outer).allowed, false, 'runs in outer, which holds the untracked 3/');
});
