// Tests for reading a merge of a pull request out of a Bash command line (design 7.1, "What guard
// checks"). Only the reading: no gh is started, and nothing is merged.
import assert from "node:assert/strict";
import test from "node:test";

import { mergesIn, readMerges } from "../hooks/lib/merge.ts";

// The design's list of spellings that must count, and the one merge of Honey Do's run.
const MUST_COUNT: readonly string[] = [
  "gh pr merge 38",
  "gh pr merge --auto --squash",
  "cd repo && gh pr merge",
  "gh pr checks 38 && gh pr merge 38",
  "timeout 60 gh pr merge 38",
  "gh pr -R owner/repo merge 38",
  "gh pr merge 70 --repo fontezbrooks/agenticDaddy --merge --match-head-commit abc",
];

// The design's list of spellings that must not count.
const MUST_NOT_COUNT: readonly string[] = [
  "gh pr view 38",
  "gh pr checks 38",
  "gh pr merge 38 --disable-auto",
  "git merge main",
  'echo "gh pr merge 38"',
];

test("every spelling the design lists as a merge counts as one", () => {
  for (const command of MUST_COUNT) {
    assert.equal(mergesIn(command), 1, command);
  }
});

test("no spelling the design lists as no merge counts", () => {
  for (const command of MUST_NOT_COUNT) {
    assert.equal(mergesIn(command), 0, command);
  }
});

test("a merge counts after every separator the shell knows, and in the background", () => {
  for (const command of [
    "git fetch; gh pr merge 1",
    "false || gh pr merge 1",
    "gh pr merge 1 | tee out.txt",
    "gh pr merge 1 &",
    "sleep 1 & gh pr merge 1",
    "git status\ngh pr merge 1",
  ]) {
    assert.equal(mergesIn(command), 1, command);
  }
});

test("a merge behind a program that starts another counts", () => {
  for (const command of [
    "env GH_TOKEN=x gh pr merge 1",
    "env -i gh pr merge 1",
    "nohup gh pr merge 1",
    "time gh pr merge 1",
    "nice -n 5 gh pr merge 1",
    "exec gh pr merge 1",
    "sudo -u me gh pr merge 1",
    "command gh pr merge 1",
    "GH_REPO=o/r gh pr merge 1",
    "timeout -s KILL 60 nohup gh pr merge 1",
    "/opt/homebrew/bin/gh pr merge 1",
    "AGENTICDADDY_MERGE=log gh pr merge 1",
  ]) {
    assert.equal(mergesIn(command), 1, command);
  }
});

test("gh pr merge with any option is a merge, --admin and --repo= too", () => {
  for (const command of [
    "gh pr merge 1 --admin --squash",
    "gh pr merge --repo=o/r 1 --rebase",
    "gh pr merge https://github.com/o/r/pull/1 --delete-branch",
    "gh pr --repo o/r merge 1",
  ]) {
    assert.equal(mergesIn(command), 1, command);
  }
});

test("asking gh for help with merge, or switching auto-merge off, merges nothing", () => {
  for (const command of [
    "gh pr merge --help",
    "gh pr merge -h",
    "gh pr merge --disable-auto 5",
    "gh pr list --search merge",
    "gh merge pr 1",
    "gh pr",
    "gh",
  ]) {
    assert.equal(mergesIn(command), 0, command);
  }
});

// A backslash at the end of a line joins it to the next one: the shell runs one command.
test("a merge split over lines with a backslash counts as one merge", () => {
  for (const command of [
    "gh api \\\n  -X PUT repos/o/r/pulls/5/merge",
    "gh pr \\\n  merge 70",
    "gh pr merge \\\n  70 --squash",
    "timeout 60 \\\n  gh pr merge 70",
    'gh api graphql \\\n  -f query="mutation { mergePullRequest(input: {}) { clientMutationId } }"',
  ]) {
    assert.equal(mergesIn(command), 1, JSON.stringify(command));
  }
});

// Found on 4ccf047 by Codex: the shell's own words in front (then, a parenthesis) hid the merge.
test("a merge inside an if, a loop, a group, a subshell or after ! counts", () => {
  for (const command of [
    "if gh pr checks 70; then gh pr merge 70 --squash; fi",
    "if false; then echo no; else gh pr merge 70; fi",
    "if false; then :; elif true; then gh pr merge 70; fi",
    "while true; do gh pr merge 70; break; done",
    "until false; do gh pr merge 70; done",
    "(gh pr merge 70 --squash)",
    "( cd repo && gh pr merge 70 )",
    "{ gh pr merge 70; }",
    "! gh pr merge 70",
    "if ! gh pr merge 70; then echo failed; fi",
  ]) {
    assert.equal(mergesIn(command), 1, command);
  }
});

test("a merge inside a command substitution counts once", () => {
  for (const command of [
    "x=$(gh pr merge 70)",
    "echo `gh pr merge 70`",
    "echo $(git fetch; gh pr merge 70)",
    "$(gh pr merge 70)",
  ]) {
    assert.equal(mergesIn(command), 1, command);
  }
});

test("the shell's own words around no merge count nothing", () => {
  for (const command of [
    "if gh pr checks 70; then echo ok; fi",
    "echo 'then gh pr merge 70'",
    "echo '(gh pr merge 70)'",
    "x=$(gh pr view 70)",
    "(git merge main)",
  ]) {
    assert.equal(mergesIn(command), 0, command);
  }
});

// Found on 86ed9ed by Codex: an apostrophe in a comment opened a quote, and an option group hid -X.
test("a comment is no command, and a quote in it hides nothing after it", () => {
  for (const command of [
    "# Merge the PR's commits\ngh pr merge 70 --squash",
    "gh pr merge 70 # it's ready",
    "echo a#b; gh pr merge 1",
    "git commit -m 'fix #12' && gh pr merge 1",
  ]) {
    assert.equal(mergesIn(command), 1, JSON.stringify(command));
  }
  for (const command of ["echo hi # gh pr merge 70", "# gh pr merge 70"]) {
    assert.equal(mergesIn(command), 0, JSON.stringify(command));
  }
});

test("gh api reads a group of short options as gh does", () => {
  for (const command of [
    "gh api -iX PUT repos/o/r/pulls/5/merge",
    "gh api -iXPUT repos/o/r/pulls/5/merge",
    "gh api -X=PUT repos/o/r/pulls/5/merge",
    "gh api -if commit_title=x repos/o/r/pulls/5/merge",
  ]) {
    assert.equal(mergesIn(command), 1, command);
  }
  for (const command of [
    "gh api -i repos/o/r/pulls/5/merge",
    "gh api -iX GET repos/o/r/pulls/5/merge",
    "gh pr merge 70 -dh",
  ]) {
    assert.equal(mergesIn(command), 0, command);
  }
});

test("a backslash and newline inside single quotes join nothing", () => {
  assert.equal(mergesIn("echo 'gh pr \\\nmerge 70'"), 0);
});

test("each merge in a command line counts once", () => {
  assert.equal(mergesIn("gh pr merge 1 && gh pr merge 2"), 2);
  assert.equal(mergesIn("gh pr merge 1; timeout 5 gh pr merge 2 &"), 2);
});

// Found on bc00f1f by Codex: a loop runs its one merge more than once. A program that starts its
// command many times (xargs, parallel, find -exec, watch, zsh repeat) is read past to the merge.
test("a program that repeats its command is read past to the merge", () => {
  for (const command of [
    "echo 70 71 | xargs -n1 gh pr merge --squash",
    "printf '70\\n71' | xargs -I{} gh pr merge {} --squash",
    "xargs -a prs.txt timeout 60 gh pr merge",
    "parallel gh pr merge {} ::: 70 71",
    "find . -name '*.pr' -exec gh pr merge {} \\;",
    "watch -n 60 gh pr merge 70",
    "repeat 2 gh pr merge 70",
  ]) {
    assert.deepEqual(
      readMerges(command),
      { count: 1, isRepeated: true },
      command
    );
  }
});

test("a merge inside a shell loop, or in its condition, repeats", () => {
  for (const command of [
    'for pr in 70 71; do gh pr merge "$pr" --squash; done',
    "for pr in 70 71\ndo\n  gh pr merge $pr\ndone",
    "for ((i = 0; i < 2; i++)); do gh pr merge 70; done",
    'while read -r pr; do gh pr merge "$pr"; done < prs.txt',
    "while true; do gh pr merge 70; break; done",
    "until gh pr merge 70; do sleep 5; done",
    "while gh pr merge 70; do :; done",
    "select pr in 70 71; do gh pr merge $pr; done",
    "for pr in 70 71; do if true; then (gh pr merge $pr); fi; done",
    "for pr in 70 71; do x=$(gh pr merge $pr); done",
    "for pr in 70 71; gh pr merge $pr",
    "foreach pr (70 71)\ngh pr merge $pr\nend",
  ]) {
    assert.deepEqual(
      readMerges(command),
      { count: 1, isRepeated: true },
      JSON.stringify(command)
    );
  }
});

test("a merge after a loop has closed, or with no loop, does not repeat", () => {
  for (const command of [
    "gh pr merge 70",
    "for f in a b; do echo $f; done; gh pr merge 70",
    "for f in a b; do echo $f; done && gh pr merge 70",
    "if true; then gh pr merge 70; fi",
    "(gh pr merge 70 --squash)",
    "x=$(gh pr merge 70)",
    "echo 'for pr in 70 71; do' && gh pr merge 70",
    "git log --format=%s | grep while; gh pr merge 70",
    "find . -name gh; gh pr merge 70",
    "echo 70 | xargs gh pr view",
  ]) {
    const { count } = readMerges(command);
    assert.deepEqual(
      readMerges(command),
      { count, isRepeated: false },
      JSON.stringify(command)
    );
  }
});

test("readMerges counts as mergesIn does, and a loop with no merge repeats nothing", () => {
  for (const command of [
    "gh pr merge 1 && gh pr merge 2",
    "for f in a b; do echo $f; done",
    "echo 1 | xargs echo",
    "",
  ]) {
    assert.equal(readMerges(command).count, mergesIn(command), command);
  }
  assert.equal(readMerges("for f in a b; do echo $f; done").isRepeated, false);
  assert.equal(readMerges("echo 1 | xargs echo").isRepeated, false);
});

// GitHub REST: PUT /repos/{owner}/{repo}/pulls/{pull_number}/merge, and merge-async. A GET of the
// same path only asks whether it was merged.
test("gh api merges through the REST path with a method that is not GET", () => {
  for (const command of [
    "gh api -X PUT repos/o/r/pulls/5/merge",
    "gh api --method PUT /repos/o/r/pulls/5/merge",
    "gh api --method=put repos/{owner}/{repo}/pulls/5/merge -f merge_method=squash",
    "gh api -XPUT repos/o/r/pulls/5/merge-async",
    "gh api repos/o/r/pulls/5/merge -f commit_title=x",
    "gh api repos/o/r/pulls/5/merge --input body.json",
    "gh api -H 'Accept: application/vnd.github+json' -X PUT repos/o/r/pulls/5/merge",
    "timeout 30 gh api -X PUT repos/o/r/pulls/5/merge",
  ]) {
    assert.equal(mergesIn(command), 1, command);
  }
});

test("gh api reading the merge path, or another path, merges nothing", () => {
  for (const command of [
    "gh api repos/o/r/pulls/5/merge",
    "gh api -X GET repos/o/r/pulls/5/merge -f x=1",
    "gh api repos/o/r/pulls/5/merge-async/0e1f",
    "gh api -X PUT repos/o/r/pulls/5/requested_reviewers",
    "gh api repos/o/r/pulls/5",
    "gh api -X PATCH repos/o/r/pulls/5 -f title=merge",
    "gh api",
  ]) {
    assert.equal(mergesIn(command), 0, command);
  }
});

// GitHub GraphQL: mergePullRequest, enablePullRequestAutoMerge, enqueuePullRequest.
test("gh api graphql merges when its query names a mutation that merges", () => {
  for (const command of [
    "gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: \"X\"}) { clientMutationId } }'",
    "gh api graphql -f query='mutation{enablePullRequestAutoMerge(input:{pullRequestId:\"X\"}){clientMutationId}}'",
    "gh api graphql -F query='mutation { enqueuePullRequest(input: {pullRequestId: \"X\"}) { clientMutationId } }'",
  ]) {
    assert.equal(mergesIn(command), 1, command);
  }
});

test("gh api graphql with no mutation that merges merges nothing", () => {
  for (const command of [
    "gh api graphql -f query='{ viewer { login } }'",
    "gh api graphql -f query='mutation { disablePullRequestAutoMerge(input: {pullRequestId: \"X\"}) { clientMutationId } }'",
    "gh api repos/o/r/issues -f body=mergePullRequest",
  ]) {
    assert.equal(mergesIn(command), 0, command);
  }
});

test("an empty or odd command line counts no merge and never throws", () => {
  for (const command of ["", "   ", "'", '"gh pr merge', ";;", "&&"]) {
    assert.equal(mergesIn(command), 0, JSON.stringify(command));
  }
});

// Found on 7c5e49c by Codex: a redirection in front of gh stood as the program, so the merge was
// not read. The shell takes a redirection out wherever it stands, with its target.
test("a merge behind a redirection counts, wherever the redirection stands", () => {
  for (const command of [
    "2>/dev/null gh pr merge 70 --squash",
    ">log gh pr merge 70",
    "> log gh pr merge 70",
    ">>log gh pr merge 70",
    "&>/dev/null gh pr merge 70",
    "&>> log gh pr merge 70",
    "<f gh pr merge 70",
    "< f gh pr merge 70",
    "2>&1 gh pr merge 70",
    "2> '/tmp/a b' gh pr merge 70",
    "{fd}>log gh pr merge 70",
    "<<<70 gh pr merge 70",
    "timeout 60 >log gh pr merge 70",
    "env >log GH_TOKEN=x gh pr merge 70",
    "gh >/dev/null pr merge 70",
    "gh>/dev/null pr merge 70",
    "gh pr merge 70 --squash>log",
    "gh pr merge 70&>/dev/null",
    "gh pr merge 70 2>/dev/null",
    "if true; then 2>/dev/null gh pr merge 70; fi",
    "x=$(2>/dev/null gh pr merge 70)",
  ]) {
    assert.equal(mergesIn(command), 1, command);
  }
});

test("a quoted < or > is no redirection, and a redirection alone merges nothing", () => {
  for (const command of [
    "gh pr merge 70 --body '> note' --squash",
    'gh pr merge 70 --subject ">" --squash',
    "gh pr merge 70 -b \\> --squash",
  ]) {
    assert.equal(mergesIn(command), 1, command);
  }
  for (const command of [
    ">log",
    "2>/dev/null",
    "2>/dev/null gh pr view 70",
    "'>log' gh pr merge 70",
    ">gh pr merge 70",
  ]) {
    assert.equal(mergesIn(command), 0, command);
  }
});

// Found on 7c5e49c by Codex: GraphQL lets one request call a mutation many times, each under an
// alias. Each call merges a pull request.
test("gh api graphql counts each mutation field that merges", () => {
  const two =
    'gh api graphql -f query=\'mutation { a: mergePullRequest(input: {pullRequestId: "X"}) { clientMutationId } b: mergePullRequest(input: {pullRequestId: "Y"}) { clientMutationId } }\'';
  assert.deepEqual(readMerges(two), { count: 2, isRepeated: false });
  assert.equal(
    mergesIn(
      'gh api graphql -f query=\'mutation { mergePullRequest(input: {pullRequestId: "X"}) { clientMutationId } enqueuePullRequest(input: {pullRequestId: "Y"}) { clientMutationId } enablePullRequestAutoMerge(input: {pullRequestId: "Z"}) { clientMutationId } }\''
    ),
    3
  );
});

test("an operation named like a mutation that merges is no second merge", () => {
  for (const command of [
    "gh api graphql -f query='mutation mergePullRequest { mergePullRequest(input: {pullRequestId: \"X\"}) { clientMutationId } }'",
    "gh api graphql -f query='mutation MergeIt($id: ID!) { mergePullRequest(input: {pullRequestId: $id}) { clientMutationId } }' -f id=X",
  ]) {
    assert.equal(mergesIn(command), 1, command);
  }
});

// Found on 7c5e49c in round 4: a function's name stood as the program, so the merge in its body
// was not read. A function can be called more than once, so a line that defines one repeats.
test("a merge in a shell function's body counts and repeats", () => {
  for (const command of [
    "f(){ gh pr merge 70; }; f",
    "f() { gh pr merge 70; }; f; f",
    "f () { gh pr merge 70 --squash; }",
    "function f { gh pr merge 70; }; f",
    "function f() { gh pr merge 70; }",
    "f() ( gh pr merge 70 ); f",
    "f() {\n  gh pr merge 70\n}\nf",
    "f() { 2>/dev/null gh pr merge 70; }; f",
  ]) {
    assert.deepEqual(
      readMerges(command),
      { count: 1, isRepeated: true },
      JSON.stringify(command)
    );
  }
});

test("a function with no merge repeats nothing, and a merge beside it still counts", () => {
  assert.deepEqual(readMerges("f() { echo hi; }; f; f"), {
    count: 0,
    isRepeated: false,
  });
  assert.deepEqual(readMerges("(gh pr merge 70)"), {
    count: 1,
    isRepeated: false,
  });
});
