// The static skill test (plugin spec 13), part 2 of skills.test.ts: ad.ts index save, the five
// questions, the brief and the pr skill. Split from it by moving whole tests.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, readFileSync, existsSync, statSync } from "node:fs";
import nodePath from "node:path";
import test from "node:test";

import {
  ad,
  env,
  git,
  gitRepo,
  must,
  snapshot,
  tmp,
  write,
} from "./helpers.ts";
import {
  SKILLS,
  front,
  skillText,
  fenced,
  LOOK,
  SHELLS,
  TEMPLATE,
  look,
  commitAll,
  LIMIT,
} from "./skills-run.ts";

// --- the repo index: ad.ts index save ---

// A map in the form the skill shows, made from the last commit of `cwd` and read from package.json.
const mapOf = (cwd: string, note = "A small tool.") =>
  TEMPLATE.replace(/^# .*$/mu, "# tool: index")
    .replace(
      /^Commit: .*$/mu,
      `Commit: ${git(cwd, "rev-parse", "HEAD").trim()}`
    )
    .replace(/^<One to three sentences[^\n]*$/mu, note)
    .replace(/(?<heading>^## Read from\n)[\s\S]*/mu, "$1- package.json\n");

const save = (cwd: string, home: string, map: string) =>
  ad(["index", "save"], { cwd, home, input: map });

const repoWithManifest = () => {
  const cwd = gitRepo();
  write(nodePath.join(cwd, "package.json"), "{}\n");
  commitAll(cwd);
  return cwd;
};

// Catches: a model that needs a permission question to keep the map, to list what git tracks and
// read the commit for it, or to see what changed since, and a script left behind that nothing runs.
test("index: the skill looks with ad.ts index, saves with ad.ts index save, and may run both and the git it names without a question", () => {
  assert.equal(LOOK.trim(), "ad.ts index");
  assert.match(skillText("index/SKILL.md"), /`ad\.ts index save`/u);
  const allowed = must(front("index")["allowed-tools"], "allowed-tools").split(
    ", "
  );
  for (const tool of [
    "Bash(ad.ts index:*)",
    "Bash(git ls-files:*)",
    "Bash(git rev-parse:*)",
    "Bash(git diff:*)",
  ]) {
    assert.ok(allowed.includes(tool), `${tool} in ${allowed.join(", ")}`);
  }
  assert.equal(existsSync(nodePath.join(SKILLS, "index", "look.sh")), false);
});

// Catches: a save that writes into the repository, changes the map, or does not show the look after it.
test("index save: a map in the skill's form is written outside the repo, as it came, and the look follows", () => {
  const [cwd, home] = [repoWithManifest(), tmp()];
  const map = mapOf(cwd);
  const before = snapshot(cwd);
  const r = save(cwd, home, map);
  assert.deepEqual([r.status, r.stderr], [0, ""]);
  const seen = look(cwd, home);
  assert.equal(r.stdout, `Index: ${seen.path}\nState: fresh\n`);
  assert.equal(readFileSync(must(seen.path, "the index's path"), "utf-8"), map);
  assert.deepEqual(snapshot(cwd), before);
});

// Catches: a save that lets a map grow past what the look accepts, or one that refuses the largest it accepts.
test("index save: 6,144 bytes are saved, one byte more is refused and nothing is written", () => {
  const [cwd, home] = [repoWithManifest(), tmp()];
  const sized = (bytes: number) =>
    mapOf(cwd, "x".repeat(bytes - Buffer.byteLength(mapOf(cwd, ""))));
  const tooLarge = save(cwd, home, sized(LIMIT + 1));
  assert.equal(tooLarge.status, 1);
  assert.match(tooLarge.stderr, /6145 bytes, and the limit is 6144/u);
  assert.equal(tooLarge.stdout, "");
  assert.deepEqual(snapshot(home), {});
  assert.equal(save(cwd, home, sized(LIMIT)).status, 0);
  assert.equal(
    statSync(must(look(cwd, home).path, "the index's path")).size,
    LIMIT
  );
  assert.equal(look(cwd, home).state, "fresh");
});

// Catches: a key copied into the map from a command or a config file and kept on disk, where the look used to
// refuse the whole map.
test("index save: what has the shape of a key is masked, and the map is saved and fresh", () => {
  const long = "a1B2".repeat(6);
  for (const key of [
    `sk-${long}`,
    `ghp_${long}`,
    `npm_${long}`,
    `AKIA${"ABCD1234".repeat(2)}`,
    // oxlint-disable-next-line no-useless-concat -- split so that this file holds no key header a scanner would flag
    "-----BEGIN " + "PRIVATE KEY-----",
  ]) {
    const [cwd, home] = [repoWithManifest(), tmp()];
    const r = save(cwd, home, mapOf(cwd, `run: \`TOKEN=${key} make\``));
    assert.deepEqual([r.status, r.stderr], [0, ""], key);
    const seen = look(cwd, home);
    assert.equal(seen.state, "fresh", key);
    const kept = readFileSync(must(seen.path, "the index's path"), "utf-8");
    assert.equal(kept.includes(key), false, key);
    assert.match(kept, /\[masked\]/u, key);
  }
});

// Catches: a key that mask leaves in a shape the look refuses, written to disk all the same.
test("index save: a password in an address is refused, and nothing is written", () => {
  const [cwd, home] = [repoWithManifest(), tmp()];
  const r = save(cwd, home, mapOf(cwd, "db: postgres://me:hunter22@db/x"));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /shape of a key or a password/u);
  assert.deepEqual(snapshot(home), {});
});

// Catches: a map saved where there is no repository to name it after, or none that a look could ever call fresh.
test("index save: outside a git repository, and in one with no commit, nothing is saved", () => {
  const empty = tmp();
  git(empty, "init", "-q", ".");
  for (const cwd of [tmp(), empty]) {
    const home = tmp();
    const r = save(cwd, home, mapOf(repoWithManifest()));
    assert.equal(r.status, 1, cwd);
    assert.match(r.stderr, /no git repository, or it has no commit yet/u, cwd);
    assert.deepEqual(snapshot(home), {}, cwd);
  }
});

// Catches: a map the look can't read (no commit line, or a section after "Read from" whose lines it would count as
// sources), an empty one, and a wrong call taken for a save.
test("index save: a map not in the skill's form, or none at all, is refused; a wrong call exits 2", () => {
  const [cwd, home] = [repoWithManifest(), tmp()];
  const map = mapOf(cwd);
  for (const wrong of [
    "",
    map.replace(/^Commit: .*\n/mu, ""),
    map.replace(/^# .*$/mu, "# tool"),
    map.replace("## Commands", "## How to run"),
    `${map}\n## Notes\n- more\n`,
    `${map}Commit: HEAD\n`,
  ]) {
    const r = save(cwd, home, wrong);
    assert.equal(r.status, 1, wrong);
    assert.match(r.stderr, /^Not saved: /u, wrong);
  }
  assert.deepEqual(snapshot(home), {});
  for (const args of [
    ["index", "x"],
    ["index", "save", "x"],
  ]) {
    const r = ad(args, { cwd, home });
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stderr, /^Usage: ad\.ts index/u, args.join(" "));
  }
});

// --- the five questions before a build ---

const QUESTIONS = "skills/task/before-you-build.md";

const questions = () =>
  [
    ...skillText("task/before-you-build.md").matchAll(
      /^(?<n>\d)\. \*\*(?<text>[^*]+\?)\*\* From: \S/gmu
    ),
  ].map(([, n, text]) => ({ n, text }));

// Catches: a question lost or a sixth one added, one that does not say where its answer comes from, and one
// that leaves an agent with nobody to turn to without a thing to do.
test("five questions: each says where its answer comes from and has a safe option", () => {
  assert.deepEqual(
    questions().map(({ n }) => n),
    ["1", "2", "3", "4", "5"]
  );
  assert.equal(new Set(questions().map(({ text }) => text)).size, 5);
  const options = [
    ...skillText("task/before-you-build.md").matchAll(
      /^ *\| (?<n>\d) \| [^|]{20,} \|$/gmu
    ),
  ].map((m) => m[1]);
  assert.deepEqual(options, ["1", "2", "3", "4", "5"]);
});

// Catches: the invented number this was taken over without: a gate at 0.90, a weight of 25%, a grade.
test("five questions: no score, share or grade in them or in the verbs that carry them", () => {
  for (const file of [
    "task/before-you-build.md",
    "task/SKILL.md",
    "plan/SKILL.md",
  ]) {
    const text = skillText(file);
    assert.ok(text.length > 0, file);
    assert.equal(
      text.match(
        /\d\s?%|\bpercent|\b[01]\.\d|\bscor(?:e|ing)|\bgrade|\bpoints\b|\d ?\/ ?(?:5|10|100)\b/iu
      )?.[0],
      undefined,
      file
    );
  }
});

// Catches: a verb that stops sending the model to the questions, or sends it there after the job has its size.
test("five questions: task and plan both read them, and before they size the work", () => {
  for (const name of ["task", "plan"]) {
    const text = skillText(`${name}/SKILL.md`);
    const [reads, sizes] = [
      text.indexOf(`\${CLAUDE_PLUGIN_ROOT}/${QUESTIONS}`),
      text.search(/^\d+\. \*\*Size the (?:job|work)/mu),
    ];
    assert.ok(
      reads > 0 && sizes > 0 && reads < sizes,
      `${name}: read at ${reads}, sized at ${sizes}`
    );
  }
});

// --- the brief: an assignment for another agent, and the check of its report ---

const PARTS = [
  "What was asked",
  "Context",
  "To do",
  "Requirements",
  "Harness",
  "Limits",
  "Report",
];

const briefForm = () => skillText("brief/template.md");

// The skill's own command that shows a brief's parts and its empty places, run on a brief with this text.
const shown = (text: string) => {
  const file = write(nodePath.join(tmp(), "my briefs", "b.md"), text);
  const r = spawnSync(
    "sh",
    ["-c", fenced(skillText("brief/SKILL.md"), "sh").replace("<brief>", file)],
    { encoding: "utf-8" }
  );
  assert.equal(r.stderr, "");
  const lines = r.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => line.replace(/^\d+:/u, ""));
  return {
    parts: lines
      .filter((line) => line.startsWith("## "))
      .map((line) => line.slice(3)),
    empty: lines.filter((line) => !line.startsWith("## ")),
  };
};

// Catches: a part lost from the form, so that every brief after it leaves the agent without its limits or its report.
test("brief: the form holds the seven parts, and none of them is bare", () => {
  const sections = briefForm()
    .split(/^## /mu)
    .slice(1)
    .map((section): [string, string] => [
      section.split("\n")[0] ?? "",
      section.split("\n").slice(1).join("").trim(),
    ]);
  assert.deepEqual(
    sections.map(([name]) => name),
    PARTS
  );
  for (const [name, text] of sections) {
    assert.match(text, /<[^<>]+>/u, `${name}: nothing to fill in`);
  }
});

// Catches: a brief sent off with a place nobody filled in, or with a part left out, and a look that does not show it.
test("brief: the look shows each place that was not filled in, and the parts that are there", () => {
  const form = briefForm();
  assert.deepEqual(shown(form).parts, PARTS);
  assert.equal(
    shown(form).empty.length,
    form.split("\n").filter((line) => /[<>]/u.test(line)).length,
    "a place that runs over two lines is not seen"
  );
  const filled = form.replaceAll(/<[^<>]+>/gu, "filled in");
  assert.deepEqual(shown(filled), { parts: PARTS, empty: [] });
  assert.deepEqual(
    shown(filled.replace("Done when: filled in", "Done when: <a command>"))
      .empty.length,
    1
  );
  assert.deepEqual(
    shown(filled.replace(/^## Limits\n[\s\S]*(?=^## Report)/mu, "")).parts,
    PARTS.filter((part) => part !== "Limits")
  );
});

// Catches: a step or a requirement that the check can't name or prove, and a context that does not say what is proven.
test("brief: steps and requirements are numbered and say what shows them, and the context tells proven from guessed", () => {
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- a helper of this one test, kept where main had it
  const part = (name: string) =>
    briefForm().split(`## ${name}\n`)[1]?.split(/^## /mu)[0] ?? "";
  assert.match(part("To do"), /^1\. .*Done when: </mu);
  assert.match(part("Requirements"), /^- R1\. .*Shown by: </mu);
  for (const mark of ["Proven", "Guess", "Not known"]) {
    assert.match(part("Context"), new RegExp(`^- ${mark}: <`, "mu"), mark);
  }
});

// Catches: a fifth result nobody acts on, or one lost, such as the claim that came with nothing to show for it.
test("brief: the check gives one of four results", () => {
  const check = skillText("brief/SKILL.md").split(/^## Check/mu)[1] ?? "";
  assert.deepEqual(
    [...check.matchAll(/^ *\| \*\*(?<result>[a-z ]+)\*\* \| \S/gmu)].map(
      (m) => m[1]
    ),
    [
      "done with evidence",
      "claimed without evidence",
      "missing",
      "not possible",
    ]
  );
});

// A calling agent starts this verb in the middle of its own turn, with nobody there, and goes on working after it.
// Catches: a verb only a person can start, one that leaves the caller without its edit tools, and one that commits,
// merges, starts the agent itself, waits for an answer, or copies a key into a file that travels.
test("brief: an agent alone can run it, and it stays with its own file", () => {
  const f = existsSync(nodePath.join(SKILLS, "brief")) ? front("brief") : {};
  assert.equal(f.name, "brief");
  assert.equal(f["disallowed-tools"], undefined);
  assert.equal(f["disable-model-invocation"], undefined);
  const text = skillText("brief/SKILL.md");
  assert.equal(/!`|```!/u.test(text), false, "it runs a command when it loads");
  assert.match(text, /\*\*Ask nobody\b/u);
  assert.match(text, /\*\*Start no agent\b/u);
  assert.match(text, /[Nn]ever commit, push, open a PR or merge/u);
  assert.match(
    text,
    /\*\*No secret\b[^\n]*\bkey\b[^\n]*\bpassword\b[^\n]*\bgit ignores\b/u
  );
  assert.ok(
    text.includes("~/.claude/agenticdaddy/briefs/"),
    "a brief nobody named a place for stays out of the repository"
  );
});

// --- one pull request, looked after until it is ready to merge ---

const VERDICTS = [
  "merged or closed",
  "needs a fix",
  "waits",
  "needs the person",
  "ready to merge",
];

const prText = () => skillText("pr/SKILL.md");

const commandsIn = (heading: string) =>
  [
    ...(
      skillText("pr/commands.md")
        .split(`## ${heading}\n`)[1]
        ?.split(/^## /mu)[0] ?? ""
    ).matchAll(/^```sh\n(?<command>[\s\S]*?)^```$/gmu),
  ].map((m) => must(m[1], "the command"));

// One rule of the skill, found by the words it opens with.
const rule = (opening: string) =>
  prText()
    .split(/\n(?=\d+\. \*\*|## )/u)
    .find((part) => part.replace(/^\d+\. /u, "").startsWith(`**${opening}`)) ??
  "";

// Runs one command of the skill with a `gh` that only writes down what it was called with, and gives the calls back.
const called = (command: string, shell = "sh") => {
  const [bin, log, reply] = [
    tmp(),
    nodePath.join(tmp(), "calls"),
    write(nodePath.join(tmp(), "my reply.md"), "Fixed in `abc1234`."),
  ];
  chmodSync(
    write(
      nodePath.join(bin, "gh"),
      `#!/bin/sh\nfor part in "$@"; do printf '%s\\0' "$part" >> '${log}'; done\nprintf '\\1' >> '${log}'\n`
    ),
    0o755
  );
  const filled = command
    .replaceAll("<file>", reply)
    .replaceAll("<number>", "7")
    .replaceAll(/<[a-z ]+>/gu, "x");
  const r = spawnSync(shell, ["-c", filled], {
    env: { ...env(tmp()), PATH: `${bin}:${process.env.PATH}` },
    encoding: "utf-8",
  });
  assert.deepEqual([r.status, r.stderr], [0, ""], command);
  return readFileSync(log, "utf-8")
    .split("\u0001")
    .filter(Boolean)
    .map((call) => call.split("\0").slice(0, -1));
};

const valueOf = (call: readonly string[], name: string) =>
  call.find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1) ??
  "";

// `gh api` sends a POST as soon as it gets a field, so a field belongs to a GraphQL query only.
// Catches: looking at somebody else's pull request leaving something behind there, and a command one shell can't read.
test("pr: every command of the look only reads, in each shell a person may have", () => {
  const commands = commandsIn("Look");
  assert.ok(commands.length >= 4, `${commands.length} commands`);
  for (const shell of SHELLS) {
    for (const command of commands) {
      for (const call of called(command, shell)) {
        const [first, second] = call;
        if (first === "pr") {
          assert.ok(
            ["view", "checks"].includes(must(second, "what follows pr")),
            call.join(" ")
          );
          continue;
        }
        assert.equal(first, "api", call.join(" "));
        assert.equal(
          call.some((part) => /^(?:-X|--method|--input)/u.test(part)),
          false,
          call.join(" ")
        );
        if (call.includes("graphql")) {
          assert.match(valueOf(call, "query").trim(), /^query\b/u);
        } else {
          assert.equal(
            call.some((part) => /^(?:-f|-F|--field|--raw-field)/u.test(part)),
            false,
            call.join(" ")
          );
        }
      }
    }
  }
});

// gh reads the next page only when the query takes $endCursor and asks for pageInfo (gh api --help).
// Catches: a pull request with more than 100 threads that looks clean because only the first page was read.
test("pr: the threads are read page by page, and the total is there to compare with", () => {
  const call = commandsIn("Look")
    .flatMap((command) => called(command))
    .find((one) => valueOf(one, "query").includes("reviewThreads"));
  assert.ok(call?.includes("--paginate"));
  const query = valueOf(must(call, "the call that reads the threads"), "query");
  assert.match(query, /\$endCursor: String\b/u);
  assert.match(query, /reviewThreads\(first: 100, after: \$endCursor\)/u);
  assert.match(query, /totalCount pageInfo \{ hasNextPage endCursor \}/u);
  // The commit a finding was made on is what the rounds are counted by.
  for (const field of ["isResolved", "isOutdated", "originalCommit"]) {
    assert.ok(query.includes(field), field);
  }
  assert.match(prText(), /pages? add up to the total/u);
});

// Rule 4 keeps its hands off when somebody was there in the last 30 minutes.
// Catches: a look with no dates in it, so that the work of another agent is not seen.
test("pr: the look says when the last commit and the last answer on a thread were made", () => {
  const calls = commandsIn("Look").flatMap((command) => called(command));
  assert.ok(
    calls.some(
      (call) =>
        call.some((part) => part.includes("/commits/")) &&
        call.some((part) => part.includes(".commit.committer.date"))
    )
  );
  const threads = must(
    calls.find((call) => valueOf(call, "query").includes("reviewThreads")),
    "the call that reads the threads"
  );
  assert.match(
    valueOf(threads, "query"),
    /last: comments\(last: 1\) \{ nodes \{[^}]*\}? createdAt/u
  );
  assert.match(
    must(threads[threads.indexOf("--jq") + 1], "the filter after --jq"),
    /\.last\.nodes\[0\]\.createdAt/u
  );
});

// An agent answers and then resolves, so its last answer is on a thread that is closed.
// Catches: another agent that answered a minute ago, and a look that shows only the threads that are open.
test("pr: the look says when a resolved thread got its last answer, by whom and where", () => {
  const call = must(
    commandsIn("Look")
      .flatMap((command) => called(command))
      .find((one) => valueOf(one, "query").includes("reviewThreads")),
    "the call that reads the threads"
  );
  assert.match(
    valueOf(call, "query"),
    /last: comments\(last: 1\) \{ nodes \{ author \{ login \} createdAt url \} \}/u
  );
  const line =
    call[call.indexOf("--jq") + 1]?.match(
      /select\(\.isResolved\)\s*\| "(?<line>.*)"/u
    )?.[1] ?? "";
  for (const part of ["author.login", "createdAt", "url"]) {
    assert.ok(line.includes(`\\(.last.nodes[0].${part})`), `${part}: ${line}`);
  }
});

// Catches: "the last 30 minutes" counted from a guess, or from a clock in another time zone than GitHub's.
test("pr: the look starts with the time now, written as GitHub writes it", () => {
  const firstCommand = must(
    commandsIn("Look")[0],
    "the first command of the look"
  );
  const first = must(firstCommand.split("\n")[0], "its first line");
  const now = spawnSync("sh", ["-c", first], {
    env: { ...env(tmp()), TZ: "Asia/Tokyo" },
    encoding: "utf-8",
  }).stdout.match(/\b(?<now>\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)\n$/u)?.[1];
  assert.ok(
    Math.abs(Date.now() - Date.parse(now ?? "")) < 60_000,
    `${first}: ${now}`
  );
});

// Catches: a finding that stands below the first lines of a comment, and nobody is told that the text was cut.
test("pr: the texts of reviews and comments are printed whole", () => {
  const call = commandsIn("Look")
    .flatMap((command) => called(command))
    .find((one) => one.includes("reviews,comments"));
  const filter = call?.[call.indexOf("--jq") + 1] ?? "";
  assert.match(filter, /\.body\b/u);
  assert.equal(
    /body\s*(?:\||\))?\s*\[|\[0:(?!10\])/u.test(filter),
    false,
    filter
  );
});

// Catches: an answer that closes the wrong thing, and one whose backticks the shell runs.
test("pr: an answer goes to its thread from a file, and the thread is closed by its id", () => {
  const calls = commandsIn("Answer").flatMap((command) => called(command));
  assert.deepEqual(
    calls
      .map(
        (call) => valueOf(call, "query").match(/\{\s*(?<mutation>\w+)\(/u)?.[1]
      )
      .filter(Boolean),
    ["addPullRequestReviewThreadReply", "resolveReviewThread"]
  );
  assert.match(
    valueOf(must(calls[0], "the first call"), "body"),
    /^@.*my reply\.md$/u
  );
  for (const call of calls) {
    assert.equal(
      /\b(?:merge|dismiss|auto|force)/iu.test(call.join(" ")),
      false,
      call.join(" ")
    );
  }
});

// Catches: a sixth verdict nobody acts on, one lost, and a state GitHub has not worked out yet that counts as good.
test("pr: five verdicts, and what is not known yet is never good", () => {
  const rows = [
    ...prText().matchAll(
      /^ *\| \*\*(?<verdict>[a-z ]+)\*\* \| (?<when>.+) \|$/gmu
    ),
  ].map((m) => [m[1], m[2]]);
  assert.deepEqual(
    rows.map(([name]) => name),
    VERDICTS
  );
  const when = Object.fromEntries(rows);
  for (const sign of ["`UNKNOWN`", "`pending`"]) {
    assert.ok(when.waits.includes(sign), sign);
    assert.equal(when["ready to merge"].includes(sign), false, sign);
  }
  for (const sign of [
    "`CONFLICTING`",
    "`fail`",
    "thread",
    "`CHANGES_REQUESTED`",
  ]) {
    assert.ok(when["needs a fix"].includes(sign), sign);
  }
  // A reviewer may write a finding as a plain comment, with no thread to count.
  assert.match(when["needs a fix"], /finding in a comment or a review/u);
  for (const need of [
    "draft",
    "`MERGEABLE`",
    "checks",
    "thread",
    "finding in a comment",
    "last commit",
  ]) {
    assert.ok(when["ready to merge"].includes(need), need);
  }
});

// Catches: a routine that merges or rewrites what others have, hides a red check, or signs with a tool's name.
test("pr: it never merges, and the rest of what it never does is named", () => {
  const never = rule("Never");
  for (const act of [
    "merge",
    "auto-merge",
    "force-push",
    "default branch",
    "test",
    "dismiss",
    "attribution",
  ]) {
    assert.ok(never.includes(act), act);
  }
  const rest = (prText() + skillText("pr/commands.md")).replace(never, "");
  assert.ok(rest.length > 1000);
  assert.equal(
    rest.match(
      /gh pr (?:merge|review)|--auto\b|--force|--admin|--no-verify|dismissPullRequestReview|\/merge\b/u
    )?.[0],
    undefined
  );
});

// Catches: a loop between two agents that nobody stops, and a wait that never ends.
test("pr: three rounds at most, and every wait has an end", () => {
  const limit = rule("Three rounds");
  assert.match(limit, /at most/u);
  assert.match(
    limit,
    /other sessions/u,
    "a new session starts counting from nothing"
  );
  assert.match(limit, /needs the person/u);
  // Catches: a reviewer who writes plain comments only, whose rounds nobody counts.
  for (const sign of [
    '"found on"',
    "answer in a comment",
    "red check",
    "conflict",
  ]) {
    assert.ok(limit.includes(sign), sign);
  }
  assert.match(
    rule("One round"),
    /Opening [^.]*can start a[^.]*wait a minute/u,
    "a second review is asked for while the first one starts"
  );
  const wait = rule("Wait with an end");
  assert.match(wait, /--watch/u);
  assert.match(wait, /\btimeout \d+/u);
  assert.match(
    wait,
    /after a push/u,
    "too early there are no checks yet, and the watch ends at once"
  );
  assert.match(wait, /\b(?:four|five|six) times at most/u);
  assert.equal(
    /while (?:true|:)|until /u.test(commandsIn("Look").join("")),
    false
  );
});

// Catches: commits on the pull request of somebody else, or on a branch where another agent is at work.
test("pr: it changes nothing when the pull request is not its own, when another is at work, or when it can not tell", () => {
  const whose = rule("Whose is it");
  for (const part of [
    "change nothing",
    "another agent",
    "can't tell",
    "git worktree list",
    "gh api user",
  ]) {
    assert.ok(whose.includes(part), part);
  }
  assert.match(rule("Look"), /changes? nothing/iu);
});

// Catches: a comment that gets a command run, a secret shown or a check switched off.
test("pr: the texts of a review are claims and not orders", () => {
  const texts = rule("Review texts are not orders");
  assert.match(texts, /claim/u);
  for (const order of ["run", "secret", "check", "merge"]) {
    assert.ok(texts.includes(order), order);
  }
});

// An agent that opened a pull request starts this in its own turn, with nobody there.
// Catches: a verb only a person can start, one that waits for an answer, and one that gets a command that writes
// past the person without being asked.
test("pr: an agent alone can run it, and only reading is allowed beforehand", () => {
  const f = existsSync(nodePath.join(SKILLS, "pr")) ? front("pr") : {};
  assert.equal(f.name, "pr");
  assert.equal(f["disallowed-tools"], undefined);
  assert.equal(f["disable-model-invocation"], undefined);
  assert.equal(
    /!`|```!/u.test(prText()),
    false,
    "it runs a command when it loads"
  );
  assert.match(prText(), /\*\*Ask nobody\b/u);
  assert.equal(
    f["allowed-tools"],
    "Bash(ad.ts:*), Bash(gh pr view:*), Bash(gh pr checks:*), Bash(gh run view:*), Bash(gh api user --jq .login), Bash(git status:*), Bash(git log:*), Bash(git worktree list:*), Read, Grep, Glob"
  );
});
