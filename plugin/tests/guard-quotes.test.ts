// Tests for two ways a command line hid what it runs from every guard rule: an escaped quote, which
// ended or opened a string the shell does not, and a redirection in front of the program, which was
// taken for the program. Guard and the merge rule read the line as the shell does.
import assert from "node:assert/strict";
import test from "node:test";

import { mergesIn } from "../hooks/lib/merge.ts";
import { guard } from "./guard-run.ts";

const FORCE_PUSH = "git push --force origin main";
const MERGE = "gh pr merge 70";

// Codex's case on PR 71: the string ended at \" and the apostrophe of don't hid the rest.
const ESCAPED_MERGE = `printf '%s\\n' "Review says \\"don't merge yet\\""; ${MERGE} --squash`;

// Catches: a double quote inside double quotes that closes the string though a backslash escapes it.
test("an escaped double quote inside a string ends nothing, so the merge after it counts", () => {
  assert.equal(mergesIn(ESCAPED_MERGE), 1);
  assert.equal(mergesIn(`echo "say \\"don't\\""; ${MERGE}`), 1);
});

// Catches: the same, for the rules of guard: the force push after the string was hidden.
test("an escaped double quote inside a string hides no force push after it", () => {
  const { allowed, reason } = guard(`echo "say \\"don't\\""; ${FORCE_PUSH}`);
  assert.equal(allowed, false);
  assert.match(reason ?? "", /main/u);
});

// Catches: an escaped quote outside a string that opens one, and swallows the rest of the line.
test("an escaped quote outside a string opens none, so nothing after it is hidden", () => {
  for (const command of [
    `echo \\"; ${FORCE_PUSH}`,
    `echo don\\'t; ${FORCE_PUSH}`,
  ]) {
    assert.equal(guard(command).allowed, false, command);
  }
  assert.equal(mergesIn(`echo don\\'t; ${MERGE}`), 1);
});

// Catches: rawWords ending the string at \" and joining the next word into a new one.
test("an escaped double quote inside a word leaves the next word an rm target", () => {
  const { allowed } = guard('rm -rf "a\\"" /');
  assert.equal(allowed, false);
});

// Catches: a backslash taken as an escape inside single quotes, where the shell has none.
test("a backslash escapes nothing inside single quotes", () => {
  assert.equal(guard(`echo 'a\\'; ${FORCE_PUSH}`).allowed, false);
  assert.equal(mergesIn(`echo 'a\\'; ${MERGE}`), 1);
});

// Catches: an escaped backslash read as escaping the quote after it: \\" ends the string.
test("an escaped backslash before a quote leaves the quote closing the string", () => {
  assert.equal(mergesIn(`echo "a\\\\"; ${MERGE}`), 1);
  assert.equal(mergesIn(`echo "a\\\\" "${MERGE}"`), 0);
  assert.equal(guard(`echo "a\\\\"; ${FORCE_PUSH}`).allowed, false);
});

// Catches: escaped quotes read so loosely that quoted text becomes a command.
test("escaped quotes in a string alone stay allowed and merge nothing", () => {
  assert.equal(guard('echo "say \\"hi\\""').allowed, true);
  assert.equal(mergesIn(`echo "say \\"${MERGE}\\""`), 0);
});

// The redirections the shell takes out before it starts the program, each in front of it.
const LEADING_REDIRECTS: readonly string[] = [
  "2>/dev/null",
  ">f",
  "2>&1",
  "<in",
  "&>/dev/null",
  ">|f",
  "> f",
  "2> /dev/null",
];

// Catches: commandOf taking a leading redirection for the program, or parts splitting >| as a pipe.
test("a force push behind a leading redirect is denied like one without", () => {
  for (const redirect of LEADING_REDIRECTS) {
    const command = `${redirect} ${FORCE_PUSH}`;
    const { allowed, reason } = guard(command);
    assert.equal(allowed, false, command);
    assert.match(reason ?? "", /main/u, command);
  }
});

// Catches: commandOf taking out a redirection only at the very front, not behind a wrapper.
test("a force push behind a wrapper and then a redirect is denied", () => {
  for (const command of [
    `sudo 2>/dev/null ${FORCE_PUSH}`,
    `timeout 5 >f ${FORCE_PUSH}`,
    `GIT_TRACE=0 2>&1 ${FORCE_PUSH}`,
  ]) {
    assert.equal(guard(command).allowed, false, command);
  }
});

// Catches: the same for the merge rule, which split >| into a pipe and read f as the program.
test("a merge behind a leading redirect counts once", () => {
  for (const redirect of LEADING_REDIRECTS) {
    assert.equal(mergesIn(`${redirect} ${MERGE}`), 1, redirect);
  }
  assert.equal(mergesIn(`${MERGE} >|log`), 1);
});

// Catches: an escaped > taken for the start of >|, so the pipe after it joins the next command in.
test("a pipe after an escaped > stays a pipe, not a >| redirect", () => {
  assert.equal(guard(`echo \\>| ${FORCE_PUSH}`).allowed, false);
  assert.equal(mergesIn(`echo \\>| ${MERGE}`), 1);
});

// Catches: the merge rule's deny missing a merge behind >| in the hook itself.
test("the merge rule set to deny refuses a merge behind a redirect", () => {
  const { allowed } = guard(`>|f ${MERGE}`, undefined, {
    AGENTICDADDY_MERGE: "deny",
  });
  assert.equal(allowed, false);
});

// Catches: a cd behind a redirection not moving the folder the later checks look at.
test("a cd behind a redirect moves the folder the later checks look at", () => {
  assert.equal(guard("2>/dev/null cd /tmp && rm -rf .").allowed, false);
});

// Catches: reading redirections so loosely that an allowed command, or a quoted >, changes meaning.
test("a redirect after an allowed command, or a quoted one, stays allowed", () => {
  for (const command of [
    "git push origin feature 2>/dev/null",
    "git push origin feature >|log 2>&1",
    `">f" ${FORCE_PUSH}`,
  ]) {
    assert.equal(guard(command).allowed, true, command);
  }
  assert.equal(mergesIn(`echo ">f" ${MERGE}`), 0);
});
