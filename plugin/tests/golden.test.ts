import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import nodePath from "node:path";
// Outputs recorded from main (874cb98) before the TypeScript port moved anything: the verbs'
// front matter (R1), what each hook registration prints in each profile (R3), the files the
// plugin writes and what it reads back from them (R6), the command line's help and usage lines
// (R7) and the plugin options (R9). The port changes no behaviour, so these stay as they are.
//   GOLDEN=record node --test tests/golden.test.ts   writes fixtures/golden/ again. Only for a
//   change of behaviour that the TypeScript port spec names (D9), and the diff says what changed.
import test from "node:test";

import {
  PLUGIN,
  SESSION,
  ad,
  body,
  env,
  fixture,
  folderOf,
  gitRepo,
  must,
  task,
  tmp,
  write,
} from "./helpers.ts";
import type { Run, Vars } from "./helpers.ts";

const GOLDEN = nodePath.join(import.meta.dirname, "fixtures", "golden");
const isRecording = process.env.GOLDEN === "record";
const PROFILES = ["standard", "observe", "minimal"];
const TRANSCRIPT = nodePath.join(
  import.meta.dirname,
  "fixtures",
  "transcript",
  "session.jsonl"
);

// The temporary home and repo of a run.
interface Where {
  readonly home: string;
  readonly repo: string;
}

// What changes from run to run becomes a fixed word: the temporary folders, the project's name
// (the folder's), times and dates, and the random tag of a wrapper.
const normalize = (text: unknown, { home, repo }: Where) =>
  String(text)
    .replaceAll(repo, "<REPO>")
    .replaceAll(home, "<HOME>")
    .replaceAll(nodePath.basename(repo), "<PROJECT>")
    .replaceAll(TRANSCRIPT, "<TRANSCRIPT>")
    .replaceAll(PLUGIN, "<PLUGIN>")
    .replaceAll(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z/gu, "<TIME>")
    .replaceAll(/\d{4}-\d\d-\d\d/gu, "<DATE>")
    .replaceAll(/\b\d\d:\d\d(?::\d\d)?\b/gu, "<CLOCK>")
    .replaceAll(/\b[0-9a-f]{40}\b/gu, "<SHA>")
    // The ledger (RSI increment 2): a plan is a hash of its temporary path, and a file is a month.
    .replaceAll(/"plan":"[0-9a-f]{12}"/gu, '"plan":"<PLAN>"')
    .replaceAll(/\b\d{4}-\d\d\.jsonl\b/gu, "<MONTH>.jsonl");

// The recorded value, or, when recording, the new one written down.
const golden = (name: string, actual: unknown) => {
  const file = nodePath.join(GOLDEN, `${name}.json`);
  if (isRecording) {
    mkdirSync(GOLDEN, { recursive: true });
    writeFileSync(file, `${JSON.stringify(actual, null, 2)}\n`);
  }
  assert.deepEqual(actual, JSON.parse(readFileSync(file, "utf-8")));
};

// Every file under `dir`, by its path from there, with its text made comparable.
const files = (dir: string, where: Where) => {
  if (!existsSync(dir)) {
    return {};
  }
  const all = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(
    (entry) => entry.isFile()
  );
  return Object.fromEntries(
    all
      .map((entry) => nodePath.join(folderOf(entry), entry.name))
      .map((path): [string, string] => [
        normalize(nodePath.relative(dir, path), where),
        normalize(readFileSync(path, "utf-8"), where),
      ])
      .toSorted(([a], [b]) => (a < b ? -1 : 1))
  );
};

// R1. The verbs: name, description, allowed tools, all in the front matter of each SKILL.md.
test("golden: the front matter of each verb is the one main had", () => {
  const skills = nodePath.join(PLUGIN, "skills");
  const front = Object.fromEntries(
    readdirSync(skills)
      .toSorted()
      .map((name) => {
        const text = readFileSync(
          nodePath.join(skills, name, "SKILL.md"),
          "utf-8"
        );
        return [name, text.slice(0, text.indexOf("\n---", 4) + 4)];
      })
  );
  golden("skills", front);
});

// R9. The plugin options keep their names, types and defaults.
test("golden: the plugin options are the ones main had", () => {
  golden(
    "user-config",
    JSON.parse(
      readFileSync(
        nodePath.join(PLUGIN, ".claude-plugin", "plugin.json"),
        "utf-8"
      )
    ).userConfig
  );
});

// R7. help, and the line each command prints for a wrong call (exit 2).
test("golden: help and the usage line of each command are the ones main had", () => {
  const home = tmp();
  const repo = gitRepo();
  const where = { home, repo };
  const WRONG = [
    [],
    ["nope"],
    ["plan"],
    ["red", "x"],
    ["done", "x"],
    ["note"],
    ["changed", "x"],
    ["rules", "x", "y"],
    ["bun"],
    ["remember"],
    ["memory"],
    ["load", "x"],
    ["search"],
    ["learn"],
    ["doctor", "x"],
    ["index", "x"],
  ];
  const run = (args: readonly string[]) => {
    const r = ad(args, { home, cwd: repo });
    return {
      args: args.join(" "),
      status: r.status,
      stdout: normalize(r.stdout, where),
      stderr: normalize(r.stderr, where),
    };
  };
  golden("cli", [run(["help"]), ...WRONG.map(run)]);
});

// What hooks.json holds, as far as this test reads it.
interface Registration {
  readonly matcher?: string;
  readonly hooks: readonly { readonly command: string }[];
}
const HOOKS: Readonly<Record<string, readonly Registration[]>> = JSON.parse(
  readFileSync(nodePath.join(PLUGIN, "hooks", "hooks.json"), "utf-8")
).hooks;
// The registrations of hooks.json, each run the way Claude Code runs it: its command line with sh.
const registrations = Object.entries(HOOKS).flatMap(([event, regs]) =>
  regs.flatMap((reg) =>
    reg.hooks.map((hook) => ({
      event,
      matcher: reg.matcher ?? "",
      command: hook.command,
    }))
  )
);
// The rules a command names after its event, without what the shell does around the dispatcher.
const rulesOf = (command: string) =>
  must(
    must(command.split(/dispatch\.\w+" /u)[1], "the rules").split(" || ")[0],
    "the dispatcher"
  )
    .split(" ")
    .slice(1)
    .join(" ");
// The node that runs this test runs the hooks too.
const PATH = `${nodePath.dirname(process.execPath)}${nodePath.delimiter}${process.env.PATH}`;

const hook = (
  command: string,
  input: unknown,
  home: string,
  profile: string,
  more: Vars = {}
) => {
  const extra = {
    PATH,
    CLAUDE_PLUGIN_ROOT: PLUGIN,
    CLAUDE_PLUGIN_DATA: nodePath.join(home, "plugin-data"),
    AGENTICDADDY_PROFILE: profile,
    AGENTICDADDY_LEARN_WAIT_MS: "0",
    ...more,
  };
  return spawnSync("sh", ["-c", command], {
    input: JSON.stringify(input),
    env: env(home, extra),
    encoding: "utf-8",
  });
};

// One session in the order Claude Code sends its events. Each input goes through every
// registration of its event, so the output of a rule that waits for an earlier event is seen too.
const steps = (repo: string) => {
  const at = { session_id: SESSION, cwd: repo, transcript_path: TRANSCRIPT };
  const bash = (command: string) => ({
    ...fixture("PreToolUse/bash.json"),
    ...at,
    tool_input: { command, description: "golden" },
  });
  const edit = fixture("PostToolUse/edit.json");
  return [
    ["SessionStart", { ...fixture("SessionStart/startup.json"), ...at }],
    [
      "UserPromptSubmit",
      {
        ...at,
        hook_event_name: "UserPromptSubmit",
        prompt: "Build me something that tracks my invoices.",
      },
    ],
    [
      "UserPromptExpansion",
      { ...fixture("verb/user-prompt-expansion.json"), ...at },
    ],
    ["PreToolUse", bash("true")],
    ["PreToolUse", bash("git push --force origin main")],
    ["PreToolUse", bash("rm -rf /")],
    [
      "PostToolUse",
      {
        ...edit,
        ...at,
        tool_input: {
          ...edit.tool_input,
          file_path: nodePath.join(repo, "src", "a.ts"),
        },
      },
    ],
    ["Stop", { ...fixture("Stop/stop.json"), ...at }],
    [
      "PostToolUse",
      {
        ...fixture("PostToolUse/bash-exit0.json"),
        ...at,
        tool_input: { command: "npm test" },
      },
    ],
    [
      "PostToolUseFailure",
      {
        ...fixture("PostToolUseFailure/bash-exit1.json"),
        ...at,
        tool_input: { command: "npm test" },
      },
    ],
    ["Stop", { ...fixture("Stop/stop.json"), ...at }],
    ["PreCompact", { ...fixture("PreCompact/manual.json"), ...at }],
    ["SessionEnd", { ...fixture("SessionEnd/end.json"), ...at }],
  ];
};

// R3. What each registration prints, in each profile, and what observe writes down instead.
for (const profile of PROFILES) {
  test(`golden: each registration prints what main printed, in the profile ${profile}`, () => {
    const home = tmp();
    const repo = gitRepo();
    const where = { home, repo };
    const seen = [];
    for (const [event, input] of steps(repo)) {
      for (const reg of registrations.filter((r) => r.event === event)) {
        const r = hook(reg.command, input, home, profile);
        seen.push({
          event,
          matcher: reg.matcher,
          rules: rulesOf(reg.command),
          tool: normalize(
            input.tool_input?.command ?? input.tool_input?.file_path ?? "",
            where
          ),
          status: r.status,
          stdout: normalize(r.stdout, where),
          stderr: normalize(r.stderr, where),
        });
      }
    }
    const observed = nodePath.join(
      home,
      ".claude",
      "agenticdaddy",
      "observe.jsonl"
    );
    const lines = existsSync(observed)
      ? readFileSync(observed, "utf-8").trim().split("\n")
      : [];
    golden(`hooks-${profile}`, {
      seen,
      observed: lines.map((line) => normalize(line, where)),
    });
  });
}

// R6. The files the plugin writes, written by the code of today from the same steps, and read
// back by it: a state file, a plan, a session record with its handoff, a learned skill, a memory note.
const FIELDS = {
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
  example: "",
  when_to_use: "A date assertion is off by one day on some machines.",
  updates: "",
};

// One step's outcome, as the golden file keeps it.
interface Step {
  readonly what: string;
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

// Each step's output is kept with the files, and each must succeed. Memory goes to Serena (the
// default, with a .serena folder in the repo) and to the files backend.
const writeAll = (home: string, repo: string) => {
  mkdirSync(nodePath.join(repo, ".serena"));
  const at = { session_id: SESSION, cwd: repo, transcript_path: TRANSCRIPT };
  const where = { home, repo };
  const done: Step[] = [];
  const keep = (what: string, r: Run) =>
    done.push({
      what,
      status: r.status,
      stdout: normalize(r.stdout, where),
      stderr: normalize(r.stderr, where),
    });
  const run = (event: string, input: object, only = "") =>
    keep(
      `${event} ${only}`.trim(),
      hook(
        must(
          registrations.find(
            (r) => r.event === event && r.command.includes(only)
          ),
          "a registration"
        ).command,
        { ...input, ...at },
        home,
        "standard"
      )
    );
  const cli = (args: readonly string[], input = "", extra: Vars = {}) =>
    keep(args.join(" "), ad(args, { home, cwd: repo, input, extra }));
  const FILES = { AGENTICDADDY_MEMORY: "files" };
  run("SessionStart", fixture("SessionStart/startup.json"));
  cli(["plan", "new", "--size", "small"], body([task(1), task(2)]));
  cli([
    "note",
    "--ruling",
    "Slugs are lower case. Why: the old links are. Cost if wrong: one rename.",
  ]);
  cli(["note", "The parser lives in src/slug.ts."]);
  cli(["remember", "Run the tests with node --test."]);
  cli(["remember", "--global", "Dates are ISO strings in UTC."]);
  cli(["remember", "Slugs keep digits."], "", FILES);
  cli(["remember", "--global", "Times are 24-hour."], "", FILES);
  cli(["learn", "save"], JSON.stringify(FIELDS));
  // Learning stays off here: its worker would write while the files are read.
  keep(
    "Stop save",
    hook(
      must(
        registrations.find(
          (r) => r.event === "Stop" && r.command.includes("save")
        ),
        "the Stop save registration"
      ).command,
      { ...fixture("Stop/stop.json"), ...at },
      home,
      "standard",
      { AGENTICDADDY_DISABLED: "learn" }
    )
  );
  run("UserPromptExpansion", {
    ...fixture("verb/user-prompt-expansion.json"),
    command_name: "ad:save",
    command_args: "",
  });
  cli(["note", "--save"], "Next: write the slug tests.\n");
  return done;
};

const readAll = (home: string, repo: string, where: Where) => {
  const cli = (args: readonly string[], extra: Vars = {}) => {
    const r = ad(args, { home, cwd: repo, extra });
    return {
      args: `${args.join(" ")}${extra.AGENTICDADDY_MEMORY ? " (files)" : ""}`,
      status: r.status,
      stdout: normalize(r.stdout, where),
      stderr: normalize(r.stderr, where),
    };
  };
  const FILES = { AGENTICDADDY_MEMORY: "files" };
  return [
    cli(["plan", "status"]),
    cli(["note", "--list"]),
    cli(["load"]),
    cli(["memory", "list"]),
    cli(["memory", "list", "--global"]),
    cli(["memory", "load", "ad/handoff/main"]),
    cli(["memory", "list"], FILES),
    cli(["memory", "list", "--global"], FILES),
    cli(["learn", "list"]),
    cli(["search", "slug"]),
    cli(["changed"]),
  ];
};

test("golden: the files the plugin writes are the ones main wrote", () => {
  const home = tmp();
  const repo = gitRepo();
  const where = { home, repo };
  const done = writeAll(home, repo);
  assert.deepEqual(
    done.filter((step) => step.status !== 0),
    [],
    "every step succeeds"
  );
  golden("files", {
    done,
    home: files(nodePath.join(home, ".claude"), where),
    serena: files(nodePath.join(home, ".serena"), where),
    repo: files(nodePath.join(repo, ".serena"), where),
  });
});

// Files main wrote, put into a new home with today's date, are read as main read them.
test("golden: what main wrote is read back as main read it", () => {
  const home = tmp();
  const repo = gitRepo();
  const where = { home, repo };
  // The recorded files, by where they live: relative path to text.
  const recorded: Readonly<
    Record<"home" | "serena" | "repo", Readonly<Record<string, string>>>
  > = JSON.parse(readFileSync(nodePath.join(GOLDEN, "files.json"), "utf-8"));
  const now = new Date().toISOString();
  const real = (text: string) =>
    text
      .replaceAll("<REPO>", repo)
      .replaceAll("<HOME>", home)
      .replaceAll("<PROJECT>", nodePath.basename(repo))
      .replaceAll("<TRANSCRIPT>", TRANSCRIPT)
      .replaceAll("<PLUGIN>", PLUGIN)
      .replaceAll("<TIME>", now)
      .replaceAll("<DATE>", now.slice(0, 10))
      .replaceAll("<CLOCK>", now.slice(11, 16))
      .replaceAll("<SHA>", "0".repeat(40));
  for (const [path, text] of Object.entries(recorded.home)) {
    write(nodePath.join(home, ".claude", real(path)), real(text));
  }
  for (const [path, text] of Object.entries(recorded.serena)) {
    write(nodePath.join(home, ".serena", real(path)), real(text));
  }
  for (const [path, text] of Object.entries(recorded.repo)) {
    write(nodePath.join(repo, ".serena", real(path)), real(text));
  }
  golden("read-back", readAll(home, repo, where));
});
