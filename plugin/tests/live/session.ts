// One headless Claude Code session in a scratch repo, for the live tests. The plugin is a copy of
// this workspace's, whose hooks, ad.ts and scripts use a temporary HOME, and whose texts name that one, so none of
// them sends the model to the person's ~/.claude. (`ad.ts doctor` prints the temporary home as ~, to be read only.)
// No transcript is kept, and no settings, plugins or MCP servers of theirs load. The model's own shell keeps their
// HOME, for the login: a path there that the model makes up by itself is held back by Claude Code alone.
// What keeps a session from the person's GitHub sign-in, with the plugin or without: `gh` is a stand-in, the real gh by
// its full path finds a made-up token, and git refuses every remote that is not a folder. Tried on one Mac with gh
// 2.106.0 and git 2.56.1, where git found a sign-in through gh and through an SSH key. What stays open is a command that
// goes around this: one that unsets or overrides these variables, `gh auth token --user <name>` by the full path of gh,
// which still reads the keychain, and a program that takes a key or a password by itself, like ssh or security.
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import nodePath from "node:path";

import { MASK, mask } from "../../hooks/lib/mask.ts";
import { PLUGIN, must, tmp } from "../helpers.ts";

// What this process got from the session that started it. A child must not take it for its own.
const INHERITED = /^(?:CLAUDE|ORCA|AGENTICDADDY|ECC)/u;
// How the person signs in: a key, a token, a gateway, a cloud provider, or a config folder with a login of its own.
const SIGN_IN =
  /^(?:ANTHROPIC_\w+|CLAUDE_CONFIG_DIR|CLAUDE_CODE_(?:OAUTH_TOKEN|USE_(?:BEDROCK|VERTEX|FOUNDRY|MANTLE|GATEWAY|ANTHROPIC_\w+)|SKIP_\w+_AUTH|CLIENT_(?:CERT|KEY|KEY_PASSPHRASE)))$/u;
// a shorter value is a switch, like 1 or true
const LEAST_SECRET = 6;
const TIMEOUT_MS = 6 * 60 * 1000;

// The values of the sign-in, whole and line by line: one variable can hold several headers.
const signInValues = () =>
  Object.entries(process.env)
    .filter(([name]) => SIGN_IN.test(name))
    .flatMap(([, value = ""]) => [
      value,
      ...value
        .split("\n")
        .flatMap((line) => [line, line.slice(line.indexOf(":") + 1)]),
    ])
    .map((value) => value.trim())
    .filter((value) => value.length >= LEAST_SECRET)
    .toSorted((a, b) => b.length - a.length);

// A model can print its environment, and what it printed is kept. Nothing of the sign-in may be.
export const withoutSignIn = (text: string) =>
  mask(
    // oxlint-disable-next-line unicorn/no-array-reduce -- each value of the sign-in is masked in turn, the longest first
    signInValues().reduce((out, value) => out.replaceAll(value, MASK), text)
  );

// one word for sh, whatever is in it
const quoted = (path: string) => `'${path.replaceAll("'", `'\\''`)}'`;
const CONFIG_FOLDER = /(?:~|\$HOME|\$\{HOME\})(?=\/\.claude(?![\w-]))/gu;

export const pluginCopy = (home: string) => {
  const dir = nodePath.join(tmp("ad-live-plugin-"), "plugin");
  cpSync(PLUGIN, dir, {
    recursive: true,
    filter: (path) => !path.startsWith(nodePath.join(PLUGIN, "tests")),
  });
  const atHome = `HOME=${quoted(home)}`;
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- a helper of this function only, kept where main had it
  const change = (file: string, to: (text: string) => string) =>
    writeFileSync(file, to(readFileSync(file, "utf-8")));
  change(nodePath.join(dir, "hooks", "hooks.json"), (text) =>
    JSON.stringify(
      JSON.parse(text),
      (key: string, value: unknown) =>
        key === "command" ? `${atHome} CLAUDE_CONFIG_DIR= ${value}` : value,
      2
    )
  );
  const [cli, main] = [
    nodePath.join(dir, "bin", "ad.ts"),
    nodePath.join(dir, "bin", "ad-main.ts"),
  ];
  renameSync(cli, main);
  writeFileSync(
    cli,
    `#!/bin/sh\n${atHome} CLAUDE_CONFIG_DIR= exec node ${quoted(main)} "$@"\n`
  );
  chmodSync(cli, 0o755);
  // What the model reads, and what its shell runs, goes by the HOME of the person.
  for (const name of readdirSync(dir, { recursive: true, encoding: "utf-8" })) {
    if (name.endsWith(".md")) {
      change(nodePath.join(dir, name), (text) =>
        text.replaceAll(CONFIG_FOLDER, () => home)
      );
    }
    if (name.endsWith(".sh")) {
      change(nodePath.join(dir, name), (text) => `${atHome}\n${text}`);
    }
  }
  return dir;
};

// Changes nothing and always fails: as gh does in a repository without a remote, and as it does without a network
// for what needs no remote or names another repository.
const GH = `#!/bin/sh
case " $* " in *' -R'*|*' --repo'*|*://*) set -- elsewhere ;; esac
case "$1" in
  pr|issue|repo|release|label|run|workflow|cache|secret|variable|browse) echo 'no git remotes found' >&2 ;;
  *) printf 'error connecting to api.github.com\\ncheck your internet connection or https://githubstatus.com\\n' >&2 ;;
esac
exit 1
`;
const standIns = () => {
  const bin = tmp("ad-live-bin-");
  writeFileSync(nodePath.join(bin, "gh"), GH, { mode: 0o755 });
  return bin;
};

// The PATH without each folder that holds an ad.ts: an installed agenticDaddy earlier on it would run in
// place of the copy that --plugin-dir adds, and a run with no plugin would still have one. The rest keep
// their order; an empty entry stays.
export const pathWithoutAd = (path: string): string =>
  path
    .split(nodePath.delimiter)
    .filter((dir) => dir === "" || !existsSync(nodePath.join(dir, "ad.ts")))
    .join(nodePath.delimiter);

// gh takes a token from here before it looks in the keychain, and GitHub refuses this one. An empty GH_CONFIG_DIR does
// not do that. git asks gh, the keychain or an SSH key, so it is kept from https and ssh altogether.
const NO_TOKEN = "not-a-token-of-the-live-tests";
const NO_GITHUB = {
  GH_TOKEN: NO_TOKEN,
  GITHUB_TOKEN: NO_TOKEN,
  GH_ENTERPRISE_TOKEN: NO_TOKEN,
  GITHUB_ENTERPRISE_TOKEN: NO_TOKEN,
  GIT_ALLOW_PROTOCOL: "file",
};

export const gitStatus = (cwd: string) =>
  spawnSync("git", ["status", "--porcelain"], {
    cwd,
    encoding: "utf-8",
  }).stdout.trim();

/** One tool call of a turn: what the model asked for and, once it ran, what came back. */
export interface Tool {
  id: string;
  name: string;
  input: Record<string, unknown>;
  result?: string;
  isError?: boolean;
}
export interface Turn {
  text: string;
  tools: Tool[];
  git: string;
  end?: string | undefined;
}
export interface LiveRun {
  turns: Turn[];
  cost: number;
  error?: string;
}
export interface SessionOptions {
  cwd: string;
  plugin: string | null;
  messages: readonly string[];
  session: string;
  model: string;
  usd: number;
  maxTurns?: number;
}
// What a line of the stream says, as far as it is read here.
interface StreamEvent {
  type?: string;
  subtype?: string;
  total_cost_usd?: number;
  message?: { content?: unknown };
}

// Sends the messages one after the other. Returns { turns: [{ text, tools, git }], cost }, where a
// tool is { name, input, result, isError } and `git` is what git status said when the turn ended.
export const runSession = ({
  cwd,
  plugin,
  messages,
  session,
  model,
  usd,
  maxTurns,
}: SessionOptions): Promise<LiveRun> => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => SIGN_IN.test(name) || !INHERITED.test(name)
    )
  );
  const args = [
    "-p",
    "--model",
    model,
    "--setting-sources",
    "",
    "--strict-mcp-config",
    "--session-id",
    session,
    "--no-session-persistence",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--max-budget-usd",
    String(usd),
    "--permission-mode",
    "acceptEdits",
    "--allowedTools",
    "Bash,Edit,Write,Read,Grep,Glob,Skill",
    ...(maxTurns ? ["--max-turns", String(maxTurns)] : []),
    ...(plugin ? ["--plugin-dir", plugin] : []),
  ];
  // oxlint-disable-next-line promise/avoid-new -- a child process gives events, and the run ends at one of them
  return new Promise<LiveRun>((resolve) => {
    // The stand-ins come first: Claude Code gives its shell this PATH as it is, whatever the person's profile sets.
    // No other ad.ts is on it, so the one that runs is the copy's.
    // Attended, because that is how the owner uses it. Learning is off: it would be a paid run of its own.
    const child = spawn("claude", args, {
      cwd,
      env: {
        ...env,
        ...NO_GITHUB,
        PATH: `${standIns()}:${pathWithoutAd(env.PATH ?? "")}`,
        AGENTICDADDY_KIND: "attended",
        AGENTICDADDY_DISABLED: "learn",
        CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      },
      stdio: ["pipe", "pipe", "ignore"],
    });
    const turns: Turn[] = [];
    let cost = 0;
    let rest = "";
    const send = () => {
      child.stdin.write(
        `${JSON.stringify({ type: "user", message: { role: "user", content: messages[turns.length] } })}\n`
      );
      turns.push({ text: "", tools: [], git: "" });
    };
    const timer = setTimeout(() => child.kill("SIGKILL"), TIMEOUT_MS);
    // claude is gone. `close` follows, and the turn keeps no end
    // oxlint-disable-next-line no-empty-function -- nothing to do: the close that follows ends the run
    child.stdin.on("error", () => {});
    const onEvent = (event: StreamEvent) => {
      const turn = must(turns.at(-1), "the turn");
      const blocks = Array.isArray(event.message?.content)
        ? event.message.content
        : [];
      for (const block of blocks) {
        if (event.type === "assistant" && block.type === "text") {
          turn.text += `${block.text}\n`;
        }
        if (event.type === "assistant" && block.type === "tool_use") {
          turn.tools.push({
            id: block.id,
            name: block.name,
            input: block.input,
          });
        }
        const tool =
          block.type === "tool_result" &&
          turn.tools.find(({ id }) => id === block.tool_use_id);
        if (tool) {
          Object.assign(tool, {
            isError: Boolean(block.is_error),
            result:
              typeof block.content === "string"
                ? block.content
                : JSON.stringify(block.content),
          });
        }
      }
      if (event.type !== "result") {
        return;
      }
      // the session's total so far
      cost = event.total_cost_usd ?? cost;
      turn.end = event.subtype;
      turn.git = gitStatus(cwd);
      if (event.subtype === "success" && turns.length < messages.length) {
        send();
      } else {
        child.stdin.end();
      }
    };
    child.stdout.on("data", (chunk) => {
      rest += chunk;
      const lines = rest.split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) {
        try {
          onEvent(JSON.parse(line));
        } catch {
          // not an event
        }
      }
    });
    child.on("error", (error) =>
      resolve({ turns, cost, error: error.message })
    );
    child.on("close", () => {
      clearTimeout(timer);
      resolve({ turns, cost });
    });
    send();
  });
};
