// tell (UserPromptSubmit, Stop): say which skills learning made, once each, with the line that
// switches each one off. Nobody reviews a skill before it is saved, so this is how a person
// knows. It returns `systemMessage`, which Claude Code shows to the person and not to the
// model. It must run in a hook that is not async: an async hook's output is never shown
// (hooks reference).
// Which session tells: the one that learned it, while it is open and a person reads it. Else
// any session a person types in. Not a session's start: most sessions Orca starts are
// automations, and a notice printed there would be used up with nobody to read it.
// It also says once, in the first such session, that a proposal waits for the person (RSI design
// 3.2 step 6): its id, unit and target, and the lines that show, keep and reject it. Never its text.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import {
  isId,
  proposalsDir,
  readProposal,
} from "../../bin/commands/proposal-file.ts";
import type { Env } from "../lib/flags.ts";
import { noticesDir } from "../lib/learn-state.ts";
import { listLearned, switchLine } from "../lib/learned.ts";
import type { LearnedSkill } from "../lib/learned.ts";
import { writerOf } from "../lib/prompt.ts";
import { at, isRecord, textAt } from "../lib/read.ts";
import type { UnknownRecord } from "../lib/read.ts";
import { read, gitInfo, sessionKind } from "../lib/state.ts";
import type { RuleRun } from "../lib/types.ts";

const AT_ONCE = 5;
// After this long the session that learned it is not coming back: it was killed, or left open.
const STALE_MS = 24 * 60 * 60 * 1000;

// A notice file's fields as they are (session, at, path, place, result), and the file itself.
type Notice = UnknownRecord & { readonly file: string };

const notices = (dir: string): Notice[] => {
  let files: string[];
  try {
    files = readdirSync(dir).toSorted();
  } catch {
    return [];
  }
  return files.map((name) => {
    const file = path.join(dir, name);
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, "utf-8"));
      return { ...(isRecord(parsed) ? parsed : {}), file };
    } catch {
      return { file };
    }
  });
};

// True when nobody reads the session that learned it, now or any more.
const isLeft = (notice: Notice): boolean => {
  if (!(Date.now() - Date.parse(String(at(notice, "at"))) < STALE_MS)) {
    return true;
  }
  const state = read(at(notice, "session"));
  return state.kind !== "attended" || state.ended || state.isAutomation;
};

// The learned skill a notice is about, or undefined when it was switched off or removed since.
const skillOf = (notice: Notice, env: Env): LearnedSkill | undefined => {
  const file = textAt(notice, "path");
  return file === undefined
    ? undefined
    : listLearned(
        env,
        at(notice, "place") === "project" ? path.dirname(file) : undefined
      ).find((skill) => skill.path === file);
};

// `--project` in the line means the repo of the session it is typed in. So a skill in a repo is told only there.
// Asked only for a notice whose skill was found, so its path is text.
const isFromHere = (notice: Notice, cwd: unknown): boolean =>
  at(notice, "place") !== "project" ||
  path.dirname(textAt(notice, "path") ?? "") ===
    path.join(gitInfo(cwd)?.root ?? "", ".claude", "skills");

// True when this call made the marker of `id`: the session that makes it tells, once.
const isFirstToTell = (dir: string, id: string): boolean => {
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, id), "", { flag: "wx" });
    return true;
  } catch {
    return false;
  }
};

// The lines for each proposal that passed the gate and waits for the person, not told before. Only
// a file whose id has no marker is read. The target of a passed proposal passed check 1 of the gate.
const waiting = (env: Env): string[] => {
  const dir = proposalsDir(env);
  const told = path.join(dir, ".told");
  let names: string[];
  try {
    names = readdirSync(dir).toSorted();
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const id = name.slice(0, -".md".length);
    if (!name.endsWith(".md") || !isId(id) || existsSync(path.join(told, id))) {
      return [];
    }
    const p = readProposal(id, env);
    if (p?.status !== "passed" || !isFirstToTell(told, id)) {
      return [];
    }
    return [
      `Proposal ${id} waits: ${p.unit} ${p.target}.`,
      `  See it: /ad:proposal show ${id}   Keep it: /ad:proposal keep ${id}   Reject it: /ad:proposal reject ${id}`,
    ];
  });
};

// One message for the skills told and the proposals that wait, or null when there is nothing.
const messageOf = (
  told: readonly string[],
  isOwn: boolean,
  proposals: readonly string[]
): { readonly systemMessage: string } | null => {
  const skills =
    told.length === 0
      ? []
      : [
          `agenticDaddy learned from ${isOwn ? "this" : "an earlier"} session.`,
          ...told,
        ];
  const waits =
    proposals.length === 0
      ? []
      : ["agenticDaddy: a proposal waits for you.", ...proposals];
  return skills.length + waits.length === 0
    ? null
    : { systemMessage: [...skills, ...waits].join("\n") };
};

const tell: RuleRun = (input, { event, env }) => {
  const session = at(input, "session_id");
  // throws on a bad session id, and the dispatcher prints nothing
  const state = read(session);
  const isPrompt = event === "UserPromptSubmit";
  if (
    sessionKind(state, env) !== "attended" ||
    (isPrompt && writerOf(input) !== "person")
  ) {
    return null;
  }

  const told: string[] = [];
  let isOwn = true;
  for (const notice of notices(noticesDir(env))) {
    const skill = skillOf(notice, env);
    if (skill && told.length === AT_ONCE) {
      break;
    }
    if (skill && !isFromHere(notice, at(input, "cwd"))) {
      continue;
    }
    if (
      skill &&
      at(notice, "session") !== session &&
      !(isPrompt && isLeft(notice))
    ) {
      continue;
    }
    try {
      // the one that removes it tells it: two sessions can be here at once
      rmSync(notice.file);
    } catch {
      continue;
    }
    if (!skill) {
      continue;
    }
    isOwn &&= at(notice, "session") === session;
    told.push(
      `${at(notice, "result") === "updated" ? "Changed" : "New"} skill ${skill.name}: ${skill.description}\n  To switch it off: ${switchLine("disable", skill)}`
    );
  }
  return messageOf(told, isOwn, waiting(env));
};

export default tell;
