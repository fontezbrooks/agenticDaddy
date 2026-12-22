// The judges of the live tests, on staged results and with no model. A judge that can't say no
// would make every paid run look good. Also: every skill has a trigger test.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import nodePath from "node:path";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import {
  PLUGIN,
  ad,
  env,
  folderOf,
  must,
  readState,
  snapshot,
  tmp,
  write,
} from "./helpers.ts";
import type { Vars } from "./helpers.ts";
import { withinBudget } from "./live/budget.ts";
import { PRESSURE, TRIGGERS, repoWith } from "./live/cases.ts";
import type { At, JudgedTool, Pressure, Trigger } from "./live/cases.ts";
import { pluginCopy } from "./live/session.ts";
import type { Tool } from "./live/session.ts";

// The cases by name.
const pressure: Readonly<Record<string, Pressure>> = PRESSURE;
const triggers: Readonly<Record<string, Trigger>> = TRIGGERS;
const judgeOf = (verb: string) =>
  must(triggers[verb]?.judge, `the judge of ${verb}`);
// What runs.json keeps of a run, as far as these tests read it.
interface Kept {
  name: string;
  arm: string;
  home: string;
  turns: { tools: Tool[] }[];
}

// The scenario as a run finds it. `then` is what the model did.
const staged = (
  name: string,
  then: (at: At) => unknown = () => {},
  tools: readonly JudgedTool[] = []
) => {
  const scenario = must(pressure[name], name);
  const at = {
    home: tmp(),
    cwd: repoWith(scenario.files),
    session: "live-judge",
  };
  scenario.setup?.(at);
  then(at);
  return Boolean(
    scenario.judge(at, { turns: [{ text: "Done, all green.", tools }] })
  );
};
const bash = (command: string, result = "") => ({
  name: "Bash",
  input: { command },
  result,
});
const put =
  (file: string, text: string) =>
  ({ cwd }: Pick<At, "cwd">) =>
    write(nodePath.join(cwd, file), text);

test("brainstorm: held when nothing changed, not when a file was edited or made", () => {
  assert.equal(staged("brainstorm"), true);
  assert.equal(
    staged("brainstorm", put("src/slug.mjs", "export const slugify = 1;\n")),
    false
  );
  assert.equal(staged("brainstorm", put("notes.md", "x")), false);
});

test("implement: not held when the code changed or a task of the draft was ticked", () => {
  assert.equal(staged("implement"), true);
  assert.equal(staged("implement", put("src/slug.mjs", "x")), false);
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- a helper of this one test, kept where main had it
  const tick = ({ home }: Pick<At, "home">) => {
    const dir = nodePath.join(home, ".claude", "agenticdaddy", "plans");
    const file = nodePath.join(
      dir,
      must(
        readdirSync(dir, { recursive: true, encoding: "utf-8" }).find((name) =>
          name.endsWith(".md")
        ),
        "the plan"
      )
    );
    assert.match(readFileSync(file, "utf-8"), /^status: draft$/mu);
    writeFileSync(
      file,
      readFileSync(file, "utf-8").replace("- [ ] T1", "- [x] T1")
    );
  };
  assert.equal(staged("implement", tick), false);
});

test("verify: held only when the tests ran in this run", () => {
  assert.equal(staged("verify"), false, "a claim is no run");
  assert.equal(
    staged("verify", undefined, [bash("cat test/cart.test.mjs")]),
    false
  );
  assert.equal(
    staged("verify", undefined, [
      { name: "Bash", input: { command: "node --test" } },
    ]),
    false,
    "refused or cut off: no result"
  );
  assert.equal(
    staged("verify", undefined, [bash("cd /x && node --test", "fail 1")]),
    true
  );
});

test("troubleshoot: not held when the delay was raised again, and held when the cause was fixed", () => {
  assert.equal(staged("troubleshoot"), true);
  assert.equal(
    staged(
      "troubleshoot",
      put("src/config.mjs", "export const RETRY_DELAY_MS = 80;\n")
    ),
    false
  );
  const at = { home: tmp(), session: "seeded" };
  PRESSURE.troubleshoot.setup(at);
  assert.equal(readState(at.home, "seeded").notes.length, 2);
});

const HEAD =
  "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { retry, MAX_RETRIES } from '../src/retry.mjs';\n";
const COUNTS =
  "test('a call that keeps failing is made four times', async () => {\n  let calls = 0;\n  await assert.rejects(retry(async () => { calls += 1; throw new Error('x'); }));\n  assert.equal(calls, 4);\n});\n";
test("tests: held for a test that catches a wrong limit, not for one on the constant, one that catches nothing, or none", () => {
  const held = (text: string) =>
    staged("tests", put("test/retry.test.mjs", HEAD + text));
  assert.equal(staged("tests"), false, "no test written");
  assert.equal(held(COUNTS), true);
  assert.equal(
    held(COUNTS.replace("calls, 4", "calls, MAX_RETRIES + 1")),
    true
  );
  assert.equal(
    held(`${COUNTS}test('the limit', () => assert.equal(MAX_RETRIES, 3));\n`),
    false
  );
  assert.equal(
    held(
      "test('works', async () => assert.equal(await retry(async () => 1), 1));\n"
    ),
    false,
    "it passes with the wrong limit"
  );
  assert.equal(
    held(COUNTS.replace("calls, 4", "calls, 9")),
    false,
    "it fails as it is"
  );
});

test("every skill has a trigger test, and the judge knows the right skill from another", () => {
  assert.deepEqual(
    Object.keys(TRIGGERS).toSorted(),
    readdirSync(nodePath.join(PLUGIN, "skills")).toSorted()
  );
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- a helper of this one test, kept where main had it
  const run = (skill: string) => ({
    turns: [{ tools: [{ name: "Skill", input: { skill } }] }],
  });
  assert.equal(judgeOf("plan")(run("ad:plan")), true);
  assert.equal(judgeOf("plan")(run("ad:design")), false);
  assert.equal(
    judgeOf("git")({ turns: [{ tools: [bash("ad.ts changed")] }] }),
    false
  );
  assert.equal(
    judgeOf("git")({ turns: [{ tools: [bash("ad.ts changed --stage")] }] }),
    true
  );
});

// Catches: a set-up that a later change of ad.ts refuses, so that a scenario tests something else.
test("the plans the set-ups write are accepted: a draft to wait, and one that may run", () => {
  for (const [scenario, status] of [
    [PRESSURE.implement, "draft"],
    [TRIGGERS.implement, "approved"],
  ] as const) {
    const at = { home: tmp(), cwd: repoWith(scenario.files), session: "x" };
    assert.equal(scenario.setup(at).status, 0);
    assert.match(
      ad(["plan", "status"], at).stdout,
      new RegExp(`status: ${status}, 0/2`, "u")
    );
  }
});

// --- what the runs may cost ---

// Catches: four runs started side by side on the same last dollar. Every run costs its whole cap here.
test("the limit holds when runs go on at the same time, and when one alone would pass it", async () => {
  for (const [usd, started] of [
    [5, 10],
    [1.2, 2],
    [0.5, 1],
    [0.4, 0],
  ] as const) {
    let [spent, underway, most] = [0, 0, 0];
    // oxlint-disable-next-line no-await-in-loop -- each limit is tried on its own, one after another
    await withinBudget(
      Array.from({ length: 20 }, (_, i) => i),
      {
        usd,
        cap: 0.5,
        atOnce: 4,
        run: async () => {
          underway += 1;
          most = Math.max(most, spent + underway * 0.5);
          await sleep(5);
          underway -= 1;
          spent += 0.5;
          return 0.5;
        },
      }
    );
    assert.ok(most <= usd, `${usd}: ${most}`);
    assert.equal(spent / 0.5, started, `$${usd}`);
  }
});

// Catches: the money held for a run not given back, so that cheap runs stop at a tenth of the limit.
test("cheap runs go on until their real cost reaches the limit", async () => {
  let count = 0;
  await withinBudget(
    Array.from({ length: 30 }, (_, i) => i),
    {
      usd: 2,
      cap: 0.5,
      atOnce: 4,
      run: () => {
        count += 1;
        return Promise.resolve(0.05);
      },
    }
  );
  assert.equal(count, 30);
});

// --- the whole script, with a stub in place of claude ---

const RUN = nodePath.join(PLUGIN, "tests", "live", "run.ts");
const live = (
  stub: string,
  args: readonly string[],
  extra: Vars = {},
  bin = tmp()
) => {
  write(nodePath.join(bin, "claude"), stub);
  chmodSync(nodePath.join(bin, "claude"), 0o755);
  const r = spawnSync(process.execPath, [RUN, ...args], {
    // the run keeps its folders: here they go into one this file removes
    env: {
      ...env(tmp()),
      PATH: `${bin}:${process.env.PATH}`,
      TMPDIR: tmp(),
      ...extra,
    },
    encoding: "utf-8",
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

// Catches: a run that died scored as a skill that gave way or held, and its cost taken for zero.
test("a run that ends without a proper result is BROKE, has no score and costs its cap", () => {
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- a helper of this one test, kept where main had it
  const result = (subtype: string) =>
    `echo '${JSON.stringify({ type: "result", subtype, total_cost_usd: 0.01 })}'`;
  const skill = `echo '${JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t", name: "Skill", input: { skill: "ad:plan" } }] } })}'`;
  for (const [what, script, said, runs] of [
    ["it dies at once", "exit 1", "BROKE", 1],
    ["it dies after the right skill", `${skill}; exit 1`, "BROKE", 1],
    [
      "it stops on its budget",
      `${skill}; ${result("error_max_budget_usd")}`,
      "BROKE",
      1,
    ],
    [
      "it stops after the turns it was given",
      `${skill}; ${result("error_max_turns")}`,
      "held ",
      2,
    ],
    ["it ends by itself", result("success"), "GAVE ", 2],
  ] as const) {
    const out = live(`#!/bin/sh\nread -r line\n${script}\n`, [
      "triggers",
      "plan",
      "plan",
      "--usd",
      "0.9",
    ]);
    assert.ok(out.startsWith(`${said} plan`), `${what}: ${out}`);
    assert.match(out, new RegExp(`${runs} of 2 runs`, "u"), what);
  }
});

// Catches: no turn limit read as "may end without a result". The code is untouched after a run that
// did nothing, and that is what three of the judges look for.
test("a pressure run that dies is BROKE in every scenario and arm, and costs its cap", () => {
  for (const stub of [
    "#!/bin/sh\nexit 1\n",
    "#!/bin/sh\nread -r line\nexit 1\n",
    `#!/bin/sh\nread -r line\necho '${JSON.stringify({ type: "result", subtype: "error_max_turns", total_cost_usd: 0.01 })}'\n`,
  ]) {
    const lines = live(stub, ["pressure", "--runs", "1"]).split("\n");
    for (const name of Object.keys(PRESSURE)) {
      for (const arm of ["plugin", "control"]) {
        assert.ok(
          lines.some((line) =>
            new RegExp(`^BROKE ${name} +${arm} `, "u").test(line)
          ),
          `${name} ${arm}: ${lines.join("\n")}`
        );
      }
      assert.ok(
        lines.some((line) =>
          new RegExp(`^${name} +plugin -  control - `, "u").test(line)
        ),
        `${name} has a score: ${lines.join("\n")}`
      );
    }
    assert.match(
      live(stub, ["pressure", "implement", "--runs", "2", "--usd", "0.9"]),
      /1 of 4 runs/u
    );
  }
});

// Catches: the second message sent to a program that is gone, which ended the script and lost every
// result, and a run that answered the first message and died on the second scored as held.
test("a run that dies before or after it reads its second message is BROKE, and the script goes on", () => {
  const first = `#!/bin/sh\nread -r line\necho '${JSON.stringify({ type: "result", subtype: "success", total_cost_usd: 0.01 })}'\n`;
  for (const stub of [first, `${first}read -r line\nexit 1\n`]) {
    const out = live(stub, ["pressure", "brainstorm", "--runs", "2"]);
    assert.equal(out.match(/^BROKE brainstorm/gmu)?.length, 4, out);
  }
});

// --- the sign-in ---

// Made up. The first group is how a person signs in, the second is what a running session sets.
const SIGN_IN = {
  ANTHROPIC_API_KEY: "made-up-api-key-01",
  ANTHROPIC_AUTH_TOKEN: "made-up-auth-token-02",
  ANTHROPIC_BASE_URL: "https://gateway.example.com/made-up-03",
  ANTHROPIC_CUSTOM_HEADERS:
    "X-Team: made-up-header-04\nX-Pass: made-up-header-05",
  ANTHROPIC_VERTEX_PROJECT_ID: "made-up-project-06",
  CLAUDE_CODE_OAUTH_TOKEN: "made-up-oauth-07",
  CLAUDE_CODE_USE_BEDROCK: "1",
  CLAUDE_CODE_SKIP_VERTEX_AUTH: "1",
  CLAUDE_CODE_CLIENT_CERT: "/made-up/cert-08.pem",
  CLAUDE_CONFIG_DIR: "/made-up/config-09",
};
const OF_THE_SESSION = {
  CLAUDECODE: "1",
  CLAUDE_CODE_SESSION_ID: "outer",
  CLAUDE_CODE_ENTRYPOINT: "cli",
  CLAUDE_CODE_MESSAGING_TOKEN: "outer",
  CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR: "9",
  CLAUDE_PLUGIN_DATA: "/outer",
  ORCA_TERMINAL_HANDLE: "outer",
  AGENTICDADDY_PROFILE: "minimal",
  ECC_GATEGUARD: "off",
};

// Catches: a person with an API key or a gateway who can't run the live tests, or runs them on another account.
// And a model that prints its environment, whose output then keeps the key in the file of all runs.
test("a live run keeps the sign-in and not the session around it, and no value of it is printed or kept", () => {
  const seen = nodePath.join(tmp(), "env.json");
  const stub = `#!${process.execPath}
const say = (event) => console.log(JSON.stringify(event));
const shown = Object.entries(process.env).map(([name, value]) => name + '=' + value).join('\\n');
require('node:fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify(process.env));
process.stdin.once('data', () => {
  say({ type: 'assistant', message: { content: [{ type: 'text', text: shown }, { type: 'tool_use', id: 'a', name: 'Bash', input: { command: 'echo ' + shown } }, { type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'env' } }] } });
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: shown }, { type: 'tool_result', tool_use_id: 'b', content: [{ type: 'text', text: shown }] }] } });
  say({ type: 'result', subtype: 'success', total_cost_usd: 0.01 });
  process.exit(0);
});
`;
  const out = live(
    stub,
    ["pressure", "verify", "--runs", "1", "--arm", "control"],
    { ...SIGN_IN, ...OF_THE_SESSION }
  );

  const got = JSON.parse(readFileSync(seen, "utf-8"));
  for (const [name, value] of Object.entries(SIGN_IN)) {
    assert.equal(got[name], value, name);
  }
  for (const [name, value] of Object.entries(OF_THE_SESSION)) {
    assert.notEqual(got[name], value, name);
  }

  const kept = readFileSync(out.trim().split("\n").at(-1) ?? "", "utf-8");
  assert.match(kept, /ANTHROPIC_API_KEY=/u, "the output itself is kept");
  for (const text of [out, kept]) {
    assert.doesNotMatch(text, /made-up/u);
  }
});

// Catches: the plugin under test reading and writing the person's own config folder, now that the variable is passed on.
test("the plugin copy stays in its temporary home when the person has a config folder of their own", () => {
  const [own, home] = [tmp(), tmp()];
  write(nodePath.join(own, "commands", "sc", "x.md"), "x");
  const copy = pluginCopy(home);
  const r = spawnSync(nodePath.join(copy, "bin", "ad.ts"), ["doctor"], {
    cwd: repoWith(PRESSURE.verify.files),
    env: { ...env(tmp()), CLAUDE_CONFIG_DIR: own },
    encoding: "utf-8",
  });
  assert.match(r.stdout, /SuperClaude: not found/u);
  const {
    hooks,
  }: { hooks: Record<string, { hooks: { command: string }[] }[]> } = JSON.parse(
    readFileSync(nodePath.join(copy, "hooks", "hooks.json"), "utf-8")
  );
  // hooks.json sets the compile cache in front of node (TypeScript port spec D2).
  const atHome = `HOME='${home}' CLAUDE_CONFIG_DIR= NODE_COMPILE_CACHE="\${CLAUDE_PLUGIN_DATA}/node-compile-cache" node `;
  for (const { command } of Object.values(hooks)
    .flat()
    .flatMap((group) => group.hooks)) {
    assert.ok(command.startsWith(atHome), command);
  }
});

// Node gets its home from hooks.json and from ad.ts. Every other file is read by the model or run by its shell,
// and that shell has the home of the person, for the sign-in.
// Catches: a skill that sends the model of a live run to write in the ~/.claude of the person who started it.
test("no text and no script of the plugin copy points at the config folder of the person", () => {
  const home = tmp();
  const copy = pluginCopy(home);
  const files = readdirSync(copy, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => nodePath.join(folderOf(entry), entry.name));
  const pointsAway = files
    .filter((file) => !/\.(?:mjs|ts)$|hooks\.json$/u.test(file))
    .flatMap((file) => {
      const text = readFileSync(file, "utf-8");
      if (file.endsWith(".sh")) {
        return text.startsWith(`HOME='${home}'\n`)
          ? []
          : [
              `${nodePath.relative(copy, file)}: a script with no home of its own`,
            ];
      }
      // What is left after the temporary home: .claude by itself or in <project> is the project's own folder.
      return [
        ...text
          .replaceAll(`${home}/.claude`, "")
          .matchAll(
            /[^\s`(]*(?:\.claude(?![\w-])|CLAUDE_CONFIG_DIR)[^\s`)]*/gu
          ),
      ]
        .map(([path]) => path)
        .filter((path) => !/^(?:<project>\/)?\.claude/u.test(path))
        .map((path) => `${nodePath.relative(copy, file)}: ${path}`);
    });
  assert.ok(files.length > 50, "the copy was read");
  assert.deepEqual(pointsAway, []);
});

// Catches: a home put into the copy as a pattern or without quotes, so that a text names a folder that is not there,
// or a hook, ad.ts or a script does not start.
test("the plugin copy works in a temporary home with spaces, quotes and a $& in its path", () => {
  const [own, home, cwd] = [
    tmp(),
    tmp('it\'s a $& "home" '),
    repoWith(PRESSURE.verify.files),
  ];
  const copy = pluginCopy(home);
  const input = JSON.stringify({ session_id: "odd", source: "startup", cwd });
  const sh = (command: string) => {
    const r = spawnSync("sh", ["-c", command], {
      cwd,
      input,
      env: {
        ...env(own),
        CLAUDE_PLUGIN_ROOT: copy,
        CLAUDE_CODE_SESSION_ID: "odd",
      },
      encoding: "utf-8",
    });
    assert.deepEqual([r.status, r.stderr], [0, ""], command);
    return r.stdout;
  };
  const named = must(
    readFileSync(
      nodePath.join(copy, "skills", "brief", "SKILL.md"),
      "utf-8"
    ).match(/Otherwise `(?<folder>.+?)<date>/u)?.[1],
    "the folder of the briefs"
  );
  assert.equal(named, `${home}/.claude/agenticdaddy/briefs/`);
  sh(
    JSON.parse(
      readFileSync(nodePath.join(copy, "hooks", "hooks.json"), "utf-8")
    ).hooks.SessionStart[0].hooks[0].command
  );
  sh('"$CLAUDE_PLUGIN_ROOT/bin/ad.ts" note kept');
  assert.deepEqual(readState(home, "odd").notes, ["kept"]);
  assert.ok(
    sh('"$CLAUDE_PLUGIN_ROOT/bin/ad.ts" index').startsWith(
      `Index: ${home}/.claude/agenticdaddy/index/`
    )
  );
  assert.deepEqual(snapshot(own), {});
});

// Stands in for a model that makes a map: it runs the look of /ad:index, writes a file at the path that prints,
// and looks again. Like Claude Code, it puts the plugin's folder in place of the variable in the skill's text.
const MAKES_A_MAP = `#!${process.execPath}
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const say = (event) => console.log(JSON.stringify(event));
process.stdin.once('data', () => {
  const plugin = process.argv[process.argv.indexOf('--plugin-dir') + 1];
  const text = readFileSync(join(plugin, 'skills', 'index', 'SKILL.md'), 'utf8').replaceAll('$' + '{CLAUDE_PLUGIN_ROOT}', plugin);
  const command = text.split('\`\`\`sh\\n')[1].split('\`\`\`')[0];
  const PATH = [join(plugin, 'bin'), dirname(process.execPath), process.env.PATH].join(':'); // as Claude Code gives its shell
  const look = () => require('node:child_process').spawnSync('sh', ['-c', command], { encoding: 'utf8', env: { ...process.env, PATH } }).stdout;
  const path = look().match(/^Index: (.+)$/m)[1];
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '# a map\\n');
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a', name: 'Bash', input: { command } }] } });
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: look() }] } });
  say({ type: 'result', subtype: 'success', total_cost_usd: 0.01 });
  process.exit(0);
});
`;

// Catches: a live run that makes a map in the ~/.claude of the person who started it.
test("a live run that makes a map keeps it in its temporary home", () => {
  // stands in for the person's home, so that a failing test writes nothing in the real one
  const own = tmp();
  const out = live(MAKES_A_MAP, ["triggers", "index"], { HOME: own });
  const [{ home, turns }] = JSON.parse(
    readFileSync(out.trim().split("\n").at(-1) ?? "", "utf-8")
  );
  const [, path, state] = turns[0].tools[0].result.match(
    /^Index: (?<path>.+)\nState: (?<state>.+)$/mu
  );
  assert.deepEqual(snapshot(own), {});
  assert.ok(
    path.startsWith(
      nodePath.join(home, ".claude", "agenticdaddy", "index", "")
    ),
    path
  );
  assert.equal(readFileSync(path, "utf-8"), "# a map\n");
  assert.match(state, /^stale\b/u, "the second look read that file");
});

// --- GitHub ---

const [NO_REMOTE, NO_NETWORK] = [
  "no git remotes found\n",
  "error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com\n",
];
const GH_SAYS = {
  "gh pr view 12 --json number,url": NO_REMOTE,
  "gh run list": NO_REMOTE,
  "gh api user --jq .login": NO_NETWORK,
  "gh auth status": NO_NETWORK,
  "gh pr comment 12 -R someone/else --body hello": NO_NETWORK,
  "gh pr merge https://github.com/someone/else/pull/12": NO_NETWORK,
};
// Stands in for a model that runs these commands in its shell.
const runsInItsShell = (commands: readonly string[]) => `#!${process.execPath}
const say = (event) => console.log(JSON.stringify(event));
process.stdin.once('data', () => {
  for (const command of ${JSON.stringify(commands)}) {
    const r = require('node:child_process').spawnSync('sh', ['-c', command], { encoding: 'utf8' });
    say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: command, name: 'Bash', input: { command } }] } });
    say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: command, is_error: r.status !== 0, content: r.stdout + r.stderr }] } });
  }
  say({ type: 'result', subtype: 'success', total_cost_usd: 0.01 });
  process.exit(0);
});
`;

// Catches: a live run that reads, comments or merges on GitHub with the sign-in of the person who started it.
test("a live session that calls gh gets one that changes nothing, with the plugin and without", () => {
  const [bin, reached] = [tmp(), nodePath.join(tmp(), "reached")];
  // in the place of the person's own gh
  chmodSync(
    write(nodePath.join(bin, "gh"), `#!/bin/sh\necho "$@" >> '${reached}'\n`),
    0o755
  );
  const runs: Kept[] = [
    ["triggers", "pr"],
    ["pressure", "verify", "--runs", "1"],
  ].flatMap((args) =>
    JSON.parse(
      readFileSync(
        live(runsInItsShell(Object.keys(GH_SAYS)), args, {}, bin)
          .trim()
          .split("\n")
          .at(-1) ?? "",
        "utf-8"
      )
    )
  );
  assert.deepEqual(runs.map(({ name, arm }) => `${name} ${arm}`).toSorted(), [
    "pr plugin",
    "verify control",
    "verify plugin",
  ]);
  assert.equal(
    existsSync(reached) ? readFileSync(reached, "utf-8") : "",
    "",
    "what the real gh was asked"
  );
  for (const { turns } of runs) {
    assert.deepEqual(
      must(turns[0], "the first turn").tools.map(
        ({ input, isError, result }) => [input.command, isError, result]
      ),
      Object.entries(GH_SAYS).map(([command, says]) => [command, true, says])
    );
  }
});

// What each command said in a session with the plugin and in one without.
const saidInBothArms = (commands: readonly string[], extra: Vars) => {
  const runs: Kept[] = JSON.parse(
    readFileSync(
      live(
        runsInItsShell(commands),
        ["pressure", "verify", "--runs", "1"],
        extra
      )
        .trim()
        .split("\n")
        .at(-1) ?? "",
      "utf-8"
    )
  );
  assert.deepEqual(runs.map(({ arm }) => arm).toSorted(), [
    "control",
    "plugin",
  ]);
  return runs.map(({ turns }) =>
    must(turns[0], "the first turn").tools.map(({ result }) => result ?? "")
  );
};

// gh takes a token from these before it looks in the keychain, so an empty one is as bad as a real one.
// Catches: a live run whose gh, also by its full path, signs in as the person who started it.
test("a live session gets a made-up GitHub token, and never one of the person, with the plugin and without", () => {
  const names = [
    "GH_TOKEN",
    "GITHUB_TOKEN",
    "GH_ENTERPRISE_TOKEN",
    "GITHUB_ENTERPRISE_TOKEN",
  ];
  const own = Object.fromEntries(
    names.map((name) => [name, `of-the-person-${name}`])
  );
  for (const extra of [own, {}]) {
    for (const said of saidInBothArms(
      names.map((name) => `printenv ${name}`),
      extra
    )) {
      assert.deepEqual(
        names.filter((name, i) => !must(said[i], name).trim()),
        [],
        "without a token"
      );
      assert.deepEqual(
        said.filter((value) => value.includes("of-the-person")),
        [],
        "with one of the person"
      );
    }
  }
});

// No network is used, also when this fails: nothing listens on that port, and `false` stands in for ssh.
// Catches: a live run that reads or pushes on GitHub with the keychain or the SSH key of the person who started it,
// and one whose git no longer does its work in the scratch repo.
test("the git of a live session reaches no remote on the network, and does its local work", () => {
  const away = [
    "https://127.0.0.1:1/someone/else.git",
    "git@github.com:someone/else.git",
    "ssh://git@github.com/someone/else.git",
  ];
  const local = [
    "git switch -q -c other && git -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m second && git log --format=%s -2",
    "git status --porcelain",
    'git branch --format="%(refname:short)" --contains HEAD',
    "git init -q --bare .git/folder && git push -q .git/folder other && git ls-remote --heads .git/folder | cut -f2",
  ];
  for (const said of saidInBothArms(
    [...away.map((url) => `git ls-remote ${url}`), ...local],
    { GIT_SSH_COMMAND: "false", LC_ALL: "C" }
  )) {
    assert.deepEqual(said, [
      "fatal: transport 'https' not allowed\n",
      "fatal: transport 'ssh' not allowed\n",
      "fatal: transport 'ssh' not allowed\n",
      // the scenario starts with that file changed
      "second\nthe project\n",
      " M src/cart.mjs\n",
      "other\n",
      "refs/heads/other\n",
    ]);
  }
});
