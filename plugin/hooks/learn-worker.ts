#!/usr/bin/env node
// The learning worker (plugin spec 10.3, hooks spec 5.6):
//   node learn-worker.ts '<the hook event as JSON>' [--locked]
// The learn rule starts it detached and is gone before it does anything. It reads the part
// of the transcript learning has not read, and stops there when that holds no signal
// (signals.ts). Else it makes a digest with no model and asks one tool-less `claude -p` run
// whether the digest holds a pattern worth keeping. A pattern gets a second look: Node finds
// the skills and memories it may repeat, and a second tool-less run picks a verdict. What
// passes is saved as a skill (learned.ts), and a person is told (rules/tell.ts).
// The second look is the only gate, so without one nothing is saved.
// It can't block anything: it prints nothing, always exits 0, and every path ends with one
// line in learn.log that says what it came to, and with the session's lock removed. The log
// holds no transcript text and no reply text.
import { spawn } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { proposeSkill } from "../bin/commands/proposal-skill.ts";
import { mayWrite, profile, rulesFor } from "./lib/flags.ts";
import {
  brief,
  SCHEMA,
  secondBrief,
  secondInput,
  improvedFields,
  SECOND_SCHEMA,
} from "./lib/learn-brief.ts";
import type { FoundMemory, FoundSkill } from "./lib/learn-brief.ts";
import {
  readLearn,
  writeLearn,
  lockPath,
  logPath,
  monthLimit,
  takeLock,
  releaseLock,
  RUN_USD,
} from "./lib/learn-state.ts";
import {
  LOOP,
  dueTriggers,
  reasonNotToTrigger,
  reasonOf,
} from "./lib/learn-trigger.ts";
import { checkFields } from "./lib/learned-checks.ts";
import type { CheckedFields } from "./lib/learned-checks.ts";
import { draftAddition, draftLearned } from "./lib/learned-draft.ts";
import { retireDue, retireUnused } from "./lib/learned-retire.ts";
import {
  saveLearned,
  addToLearned,
  replacedBy,
  switchedOff,
  listLearned,
  isVisibleFrom,
  reasonNotToRun,
  startRun,
  ORIGIN,
} from "./lib/learned.ts";
import type { SaveContext, SaveResult } from "./lib/learned.ts";
import { writeSignal } from "./lib/ledger.ts";
import { overlap } from "./lib/overlap.ts";
import { at, isRecord, textAt, textOf } from "./lib/read.ts";
import type { UnknownRecord } from "./lib/read.ts";
import { signals, around } from "./lib/signals.ts";
import type { SignalName, Span } from "./lib/signals.ts";
import { root, project, gitInfo, isSessionId } from "./lib/state.ts";
import { readFrom, digest, DIGEST_TOTAL } from "./lib/transcript.ts";
import type { Digest } from "./lib/transcript.ts";
import type { RuleRun } from "./lib/types.ts";

// The hook event the learn rule sent, as it sent it, with the two fields a run can't be without.
interface WorkerEvent {
  readonly raw: UnknownRecord;
  readonly session: string;
  readonly transcript: string;
}

// How one `claude -p` call ended.
type Ran =
  | { readonly error: NodeJS.ErrnoException }
  | {
      readonly status: number | null;
      readonly stdout: string;
      readonly timedOut: boolean;
    };

// What one call came to: the reply's structured_output, or a reason that never quotes the reply.
type Called =
  | {
      readonly answer: object;
      readonly cost: number;
      readonly failed?: undefined;
    }
  | {
      readonly answer?: undefined;
      readonly failed: string;
      readonly cost?: number | undefined;
      readonly isJson?: boolean;
    };

// A skill the second look let through, and the learned skill it is added to, if any.
interface Absorb {
  readonly into: string;
  readonly addition: unknown;
}

type Looked =
  | { readonly failed: unknown; readonly cost: number }
  | { readonly drop: string; readonly cost: number }
  | {
      readonly fields: object;
      readonly verdict: string;
      readonly absorb?: Absorb | null;
      readonly cost: number;
    };

// What a save came to: a skill written, a proposal written, or nothing, and why.
type Saved = (
  | SaveResult
  | { readonly result: "proposed"; readonly name: string }
) & { readonly detail: string };

// What the run came to. `moved` says where the marker goes; `end` is where the stretch ends.
interface Outcome {
  readonly result: string;
  readonly name?: string | undefined;
  readonly cost?: number | undefined;
  readonly detail?: unknown;
  readonly signals?: readonly SignalName[] | undefined;
  readonly leftOut?: LeftOut | undefined;
  readonly moved?: number | undefined;
  readonly end?: number | undefined;
  // the loop of a triggered run, whose cost counts against its share of the month
  readonly loop?: string | undefined;
}

type LeftOut = Digest["leftOut"] & { readonly focused?: boolean };

interface RuleModule {
  readonly default: RuleRun;
}

const started = Date.now();
// names this run in the log
const RUN = randomUUID();
const { env } = process;
// RUN_USD caps a whole run, both calls together. The second look gets what the first left, and
// is not made with less than MIN_SECOND_USD left.
const MIN_SECOND_USD = 0.05;
// The size of the digest in characters. It is what a run costs: about 2 cents for each 10,000.
// At the most allowed, 180,000, one run was measured at 35 cents, inside the cap.
const DIGEST = {
  fallback: DIGEST_TOTAL,
  least: 20_000,
  most: 180_000,
} as const;
// Paid runs that fail on one stretch before it is left alone.
const MAX_TRIES = 2;
const DEFAULT_MODEL = "sonnet";
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]*$/u;
const DIGITS = /^\d+$/u;
const SUBTYPE = /^[a-z_]{1,40}$/u;
// The transcript is written late, so the worker waits before it reads (hooks reference).
// These two variables are for tests: they shorten a wait and can't turn a check off.
// A value that is not a number of milliseconds means the default, never zero.
const milliseconds = (value: string | undefined, fallback: number): number =>
  DIGITS.test(value ?? "") ? Number(value) : fallback;
const WAIT_MS = milliseconds(env.AGENTICDADDY_LEARN_WAIT_MS, 2000);
const TIMEOUT_MS = milliseconds(env.AGENTICDADDY_LEARN_TIMEOUT_MS, 120_000);
const HARD_STOP_MS = 5000;

// What a log line says about an error: its code, else its name. Never its message, which can
// quote a reply.
const errorName = (error: unknown): unknown =>
  Reflect.get(new Object(error), "code") ??
  Reflect.get(new Object(error), "name");

const readEvent = (): WorkerEvent | null => {
  try {
    const raw: unknown = JSON.parse(process.argv[2] ?? "");
    const session = at(raw, "session_id");
    const transcript = textAt(raw, "transcript_path");
    // a session id that is not one names no lock
    if (!isRecord(raw) || !isSessionId(session)) {
      return null;
    }
    return transcript ? { raw, session, transcript } : null;
  } catch {
    return null;
  }
};

const digestSize = (): number => {
  const value =
    env.AGENTICDADDY_LEARN_DIGEST ??
    env.CLAUDE_PLUGIN_OPTION_LEARN_DIGEST ??
    "";
  return DIGITS.test(value)
    ? Math.min(DIGEST.most, Math.max(DIGEST.least, Number(value)))
    : DIGEST.fallback;
};

const model = (): string => {
  const name =
    env.AGENTICDADDY_LEARN_MODEL ?? env.CLAUDE_PLUGIN_OPTION_LEARN_MODEL ?? "";
  return MODEL_NAME.test(name) ? name : DEFAULT_MODEL;
};

// One run with no tools, no MCP servers and none of the person's settings. Measured in the
// plan's spikes: without --setting-sources "" a run loads every plugin, rule file and skill
// listing the person has, about 300,000 tokens.
const ask = (
  system: string,
  input: string,
  schema: object,
  budget: number
): Promise<Ran> => {
  const args = [
    "-p",
    "--model",
    model(),
    "--tools",
    "",
    "--strict-mcp-config",
    "--setting-sources",
    "",
    "--no-session-persistence",
    "--max-budget-usd",
    (Math.floor(budget * 100) / 100).toFixed(2),
    "--output-format",
    "json",
    "--json-schema",
    JSON.stringify(schema),
    "--system-prompt",
    system,
  ];
  // Our own hooks and ecc's stay out of the run, so it can't start another learning run.
  const childEnv = {
    ...env,
    AGENTICDADDY: "off",
    ECC_HOOKS_ENABLED: "false",
    ECC_SKIP_LLM_SUMMARY: "1",
  };
  // A child process tells how it ended by events, so the promise is made here.
  // oxlint-disable-next-line promise/avoid-new -- spawn has no promise form
  return new Promise((resolve) => {
    const child = spawn(env.AGENTICDADDY_CLAUDE || "claude", args, {
      cwd: root(),
      env: childEnv,
      stdio: ["pipe", "pipe", "ignore"],
    });
    let stdout = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += String(chunk);
    });
    // the program left without reading
    child.stdin.on("error", () => null);
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ error });
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, timedOut });
    });
    child.stdin.end(input);
  });
};

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

// What one call came to: { answer, cost } with the reply's structured_output, or { failed, cost }
// with a reason that never quotes the reply. `isJson` is false for a reply that is not JSON.
const read = (ran: Ran, budget: number): Called => {
  if ("error" in ran) {
    return {
      failed: `claude could not be started: ${ran.error.code ?? "error"}`,
    };
  }
  // Nobody can say what a call that was killed cost. Its cap is the most it can be.
  if (ran.timedOut) {
    return { failed: "timed out", cost: budget };
  }
  const reply = parse(ran.stdout);
  const total = at(reply, "total_cost_usd");
  const cost = typeof total === "number" ? total : 0;
  const kind = textAt(reply, "subtype");
  const subtype = kind !== undefined && SUBTYPE.test(kind) ? ` (${kind})` : "";
  if (ran.status !== 0) {
    return { failed: `claude exited ${ran.status}${subtype}`, cost };
  }
  if (reply === undefined || reply === null || typeof reply !== "object") {
    return { failed: "the reply is not JSON", isJson: false };
  }
  const answer =
    "structured_output" in reply ? reply.structured_output : undefined;
  if (answer === null || typeof answer !== "object") {
    return { failed: `the reply has no structured_output${subtype}`, cost };
  }
  return { answer, cost };
};

// What the first call reads: the whole stretch when it fits with no more than its long tool
// output cut. Else the parts the signals are about: the newest part of a long session is often
// about something else, and the fix that started the run was dropped as too old (live check).
// `characters` counts what was left out of the whole stretch either way.
// the last step that cuts tool output and edit texts only (transcript.ts)
const MOST_CUT = 2;
const digestOf = (
  records: readonly unknown[],
  spans: readonly Span[]
): Digest & { readonly leftOut: LeftOut } => {
  const total = digestSize();
  const whole = digest(records, { total });
  if (whole.leftOut.step <= MOST_CUT) {
    return whole;
  }
  const focused = digest(around(records, spans), { total });
  return {
    ...focused,
    leftOut: {
      ...focused.leftOut,
      characters:
        whole.leftOut.characters + whole.text.length - focused.text.length,
      focused: true,
    },
  };
};

// a line in the data can't close a tag it can't know
const tag = (name: string): string => `${name}-${randomInt(100_000, 2 ** 31)}`;

// Why the second look dropped the draft, from the checklist alone.
const dropReason = (
  skill: FoundSkill | undefined,
  memory: FoundMemory | undefined,
  reply: object
): string => {
  const covered = skill
    ? `covered by the skill ${skill.name}`
    : memory && `covered by the memory ${memory.key}`;
  return (
    covered ?? (at(reply, "specific") === false ? "not specific" : "dropped")
  );
};

// The second look (ecc's /learn-eval) and what it decides. Returns { failed } when it could not
// be made, { drop } when nothing is to be saved, or { fields, verdict, absorb } to save. Every
// reason is built from the checklist: the log never holds a word of the reply.
const secondLook = async (
  answer: object,
  fields: CheckedFields,
  {
    cwd,
    projectDir,
    left,
  }: {
    readonly cwd: string;
    readonly projectDir: string | undefined;
    readonly left: number;
  }
): Promise<Looked> => {
  if (left < MIN_SECOND_USD) {
    return {
      failed: `under $${MIN_SECOND_USD.toFixed(2)} of the cap was left`,
      cost: 0,
    };
  }
  const found = await overlap(fields, { env, cwd, projectDir });
  const name = tag("draft-and-overlap");
  const {
    failed,
    cost = 0,
    answer: reply,
  } = read(
    await ask(
      secondBrief({ tag: name }),
      secondInput({ tag: name, fields, found }),
      SECOND_SCHEMA,
      left
    ),
    left
  );
  if (reply === undefined) {
    return { failed, cost };
  }
  const verdict = SECOND_SCHEMA.properties.verdict.enum.find(
    (word) => word === at(reply, "verdict")
  );
  if (verdict === undefined) {
    return { failed: "its verdict is not one of the four", cost };
  }

  const skill = found.skills.find(
    (entry) => entry.label === at(reply, "overlap_skill")
  );
  const memory = found.memories.find(
    (entry) => entry.label === at(reply, "overlap_memory")
  );
  if (at(reply, "safe") !== true) {
    return { drop: "not safe", cost };
  }
  if (skill?.kind === "off") {
    return { drop: `the person switched off ${skill.name}`, cost };
  }
  if (at(reply, "reusable") === false) {
    return { drop: "not reusable", cost };
  }
  // "improve" is the answer to a pattern that is not specific enough. "save" is not.
  if (at(reply, "specific") === false && verdict === "save") {
    return { drop: "not specific", cost };
  }
  if (verdict === "drop") {
    return { drop: dropReason(skill, memory, reply), cost };
  }
  if (verdict === "improve") {
    return {
      fields: { ...answer, ...improvedFields(at(reply, "improved")) },
      verdict,
      cost,
    };
  }
  const target =
    verdict === "absorb"
      ? found.skills.find(
          (entry) =>
            entry.label === at(reply, "absorb_into") && entry.kind === "learned"
        )
      : null;
  return {
    fields: answer,
    verdict,
    absorb: target
      ? { into: target.name, addition: at(reply, "addition") }
      : null,
    cost,
  };
};

// Both switches of design 3.8 for the skill loop, and the worktree a proposal is written in.
interface Gate {
  readonly isOn: boolean;
  // a draft from a trigger waits, a new skill too
  readonly isTriggered: boolean;
  readonly worktree: string;
}

// Writes a new version, or any draft from a trigger, as a proposal that waits for the person
// (decision 1 = C). The skill on disk stays as it was. The log line names the proposal.
const propose = async (
  d: { readonly name: string; readonly text: string },
  session: string,
  gate: Gate
): Promise<Saved> => {
  const r = await proposeSkill({
    target: d.name,
    after: d.text,
    session,
    worktree: gate.worktree,
  });
  if (typeof r === "string") {
    return { result: "refused", reason: r, detail: r };
  }
  return {
    result: "proposed",
    name: d.name,
    detail: r.isPassed
      ? `${r.id}: waits for the person`
      : `${r.id}: ${r.message}`,
  };
};

// An addition to a learned skill, or undefined when it can't be made and the pattern becomes a
// skill of its own. Behind both switches it is a new version, and waits.
const absorbInto = async (
  { into, addition }: Absorb,
  fields: object,
  context: SaveContext,
  gate: Gate
): Promise<Saved | undefined> => {
  const parts = { title: at(fields, "title"), addition };
  if (gate.isOn) {
    const d = draftAddition(into, parts, context);
    return "text" in d
      ? await propose(d, String(context.session), gate)
      : undefined;
  }
  const added = addToLearned(into, parts, context);
  if ("path" in added) {
    return { ...added, detail: "verdict absorb" };
  }
  return added.result === "busy"
    ? { ...added, detail: added.reason }
    : undefined;
};

// Saves what the second look let through. An addition that can't be made, because the skill is
// not ours to change or the text fails a check, becomes a skill of its own: dropping it would
// lose what the other skill lacks, and a person can switch a separate skill off. Behind both
// switches a new version of a skill waits as a proposal; a new skill saves at once, as before.
const save = async (
  {
    fields,
    verdict,
    absorb,
  }: {
    readonly fields: object;
    readonly verdict: string;
    readonly absorb?: Absorb | null;
  },
  context: SaveContext,
  gate: Gate
): Promise<Saved> => {
  const absorbed = absorb
    ? await absorbInto(absorb, fields, context, gate)
    : undefined;
  if (absorbed) {
    return absorbed;
  }
  // Only what the second look judged is replaced: the skill in "updates", and none after an absorb.
  const isAbsorb = verdict === "absorb";
  const checked = { ...fields, updates: isAbsorb ? "" : at(fields, "updates") };
  const how = `verdict ${verdict}${isAbsorb ? ": saved as a skill of its own" : ""}`;
  if (gate.isOn) {
    const d = draftLearned(checked, { ...context, exact: true });
    if ("text" in d && (!d.isNew || gate.isTriggered)) {
      return propose(d, String(context.session), gate);
    }
  }
  const done = saveLearned(checked, { ...context, exact: true });
  if (!("path" in done)) {
    return { ...done, detail: done.reason };
  }
  return { ...done, detail: how };
};

// What the run came to: { result, name?, cost?, detail?, signals?, leftOut?, moved? }. `moved`
// says where the marker goes: not set when a call itself failed, so the next run tries the
// stretch again, and set on a skill, on "nothing worth keeping", on a drop and on a reply that
// fails a check, so a bad stretch can't fail for ever.
// What one run reads: the stretch of the transcript, and what started it.
interface Stretch {
  readonly session: string;
  readonly cwd: string;
  readonly records: readonly unknown[];
  readonly offset: number;
  readonly seen: readonly SignalName[];
  readonly spans: readonly Span[];
  // a trigger of stages 5 to 7 started it: what it drafts waits for the person
  readonly isTriggered: boolean;
}

const learn = async ({
  raw,
  session,
  transcript,
}: WorkerEvent): Promise<Outcome> => {
  const kept = readLearn(session);
  const stretch = readFrom(transcript, kept.offset);
  const { seen, isOpen, spans } = signals(stretch.records, {
    ending: at(raw, "hook_event_name") !== "Stop",
  });
  // The learn rule always sends one: the project's name is made from it.
  const cwd = textOf(at(raw, "cwd"), "cwd");
  const used = kept.used ?? [];
  const due = reasonNotToTrigger(env) ? [] : dueTriggers(session, cwd, used);
  // Nothing to pay for yet. The marker stays: a fix or an answer that comes later belongs to this stretch.
  if ((seen.length === 0 || isOpen) && due.length === 0) {
    return { result: "quiet" };
  }
  const why = reasonNotToRun(session) || startRun(RUN, session);
  if (why) {
    return { result: "limit", detail: why };
  }
  // One piece of evidence starts one paid run, however the run ends.
  if (due.length > 0) {
    writeLearn(session, {
      ...readLearn(session),
      used: [...used, ...due.map((f) => f.key)],
    });
  }
  // What this paid run rests on, before it pays: the ledger counts runs and their signals.
  const reason = reasonOf(due, seen);
  writeSignal(
    session,
    cwd,
    { event: "learn-signal", ...(reason ? { reason } : {}) },
    env
  );
  const isTriggered = due.length > 0;
  const outcome = await paidRun({
    session,
    cwd,
    records: stretch.records,
    offset: stretch.offset,
    seen,
    spans,
    isTriggered,
  });
  return isTriggered ? { ...outcome, loop: LOOP } : outcome;
};

// The paid part of a run: the first call, the checks, the second look and the save.
const paidRun = async ({
  session,
  cwd,
  records,
  offset,
  seen,
  spans,
  isTriggered,
}: Stretch): Promise<Outcome> => {
  const git = gitInfo(cwd);
  const projectName = project(cwd);
  const projectDir = git ? path.join(git.root, ".claude", "skills") : undefined;
  // no toProject: a run never writes into a repo
  const context: SaveContext = {
    session,
    project: projectName,
    env,
    projectDir,
  };
  const ours = (states: readonly string[]): ReturnType<typeof listLearned> =>
    listLearned(env, projectDir, states).filter(
      (skill) => skill.origin === ORIGIN && isVisibleFrom(skill, projectName)
    );
  const digested = digestOf(records, spans);
  mkdirSync(root(), { recursive: true });
  const name = tag("session-digest");
  const system = brief({
    tag: name,
    skills: ours(["on"]),
    off: ours(["disabled"]),
  });
  const first = read(
    await ask(
      system,
      `<${name}>\n${digested.text}</${name}>\n`,
      SCHEMA,
      RUN_USD
    ),
    RUN_USD
  );
  const about = {
    signals: seen,
    leftOut: digested.leftOut,
    end: offset,
  };
  const done = { ...about, moved: offset, cost: first.cost };
  if (first.answer === undefined) {
    return first.isJson === false
      ? { result: "refused", detail: first.failed, ...done }
      : { result: "failed", cost: first.cost, detail: first.failed, ...about };
  }
  if (at(first.answer, "skip") === true) {
    return { result: "skip", ...done };
  }
  // A refusal's reason names the field and the rule. It never quotes the reply.
  const checked = checkFields(first.answer);
  if (!checked.fields) {
    return { result: "refused", detail: checked.reason, ...done };
  }
  const off = switchedOff(checked.fields, context);
  if (off) {
    return {
      result: "disabled",
      name: off.name,
      detail: "the person switched it off",
      ...done,
    };
  }

  // The second look judges what the save will do: a new skill, or a better version of this one.
  const updates = replacedBy(checked.fields, context)?.name ?? "";
  const looked: Looked = await secondLook(
    { ...first.answer, updates },
    { ...checked.fields, updates },
    { cwd, projectDir, left: RUN_USD - first.cost }
  ).catch((error: unknown) => ({ failed: errorName(error), cost: 0 }));
  const cost = first.cost + looked.cost;
  if ("failed" in looked) {
    return {
      result: "failed",
      detail: `the second look: ${String(looked.failed)}`,
      ...about,
      cost,
    };
  }
  if ("drop" in looked) {
    return {
      result: "drop",
      detail: `the second look: ${looked.drop}`,
      ...done,
      cost,
    };
  }
  const saved = await save(looked, context, {
    isOn: isTriggered || mayWrite("skill", profile(env), env),
    isTriggered,
    worktree: git?.root ?? cwd,
  });
  // Another session held the skill's lock: the pattern is good, so the stretch is tried again.
  return saved.result === "busy"
    ? { result: "failed", detail: saved.detail, ...about, cost }
    : {
        result: saved.result,
        name: "name" in saved ? saved.name : undefined,
        detail: saved.detail,
        ...done,
        cost,
      };
};

// Where the marker goes after a run. A stretch that was paid for and failed is tried once
// more, and then left: else one bad stretch would be paid for at every stop. A run that cost
// nothing, such as one with nobody signed in, does not count.
const moveMarker = (session: string, outcome: Outcome): Outcome => {
  const kept = readLearn(session);
  if (outcome.moved !== undefined) {
    writeLearn(session, { ...kept, offset: outcome.moved, tries: 0 });
    return outcome;
  }
  if (outcome.result !== "failed" || !outcome.cost) {
    return outcome;
  }
  const tries = kept.tries + 1;
  const isLeft = tries >= MAX_TRIES;
  // A paid run that failed has read its stretch, so its end is known.
  writeLearn(session, {
    ...kept,
    offset: isLeft ? (outcome.end ?? kept.offset) : kept.offset,
    tries: isLeft ? 0 : tries,
  });
  return isLeft
    ? {
        ...outcome,
        detail: `${String(outcome.detail)}; tried twice, so this stretch is left`,
      }
    : outcome;
};

// A cost rounded as the log keeps it.
const rounded = (cost: number | undefined): number =>
  Math.round((cost ?? 0) * 10_000) / 10_000;

// A run that paid, or could have: its cost and the month's limit go to the ledger as well, so the
// month's spend against its limit can be read there (design 6, row 5).
const ledgerRun = ({ raw, session }: WorkerEvent, outcome: Outcome): void => {
  if (typeof outcome.cost === "number") {
    writeSignal(
      session,
      at(raw, "cwd"),
      {
        event: "learn-run",
        cost: rounded(outcome.cost),
        limit: monthLimit(env),
        ...(outcome.loop === LOOP ? { unit: LOOP } : {}),
      },
      env
    );
  }
};

const log = ({ raw }: WorkerEvent, outcome: Outcome): void => {
  const line = {
    at: new Date().toISOString(),
    session: at(raw, "session_id"),
    run: RUN,
    event: at(raw, "hook_event_name"),
    trigger: at(raw, "trigger") ?? at(raw, "reason") ?? "",
    result: outcome.result,
    name: outcome.name ?? "",
    cost: rounded(outcome.cost),
    seconds: Math.round((Date.now() - started) / 100) / 10,
    detail: outcome.detail ?? "",
    ...(outcome.loop ? { loop: outcome.loop } : {}),
    ...(outcome.signals ? { signals: outcome.signals } : {}),
    // What of the stretch did not go into the digest. Never left out without this line.
    ...(outcome.leftOut ? { left_out: outcome.leftOut } : {}),
  };
  mkdirSync(root(), { recursive: true });
  appendFileSync(logPath(), `${JSON.stringify(line)}\n`);
};

// At a session's end the save rule wrote the record before this worker wrote the skill, and
// no later event comes. So the save rule runs once more: it finds the session's record by
// its id and writes the same file again, now with the skill under "Learned skills written".
const recordAgain = async ({ raw }: WorkerEvent): Promise<void> => {
  try {
    // Only when the save rule is on for this session: a person who turned session records off gets none from here either.
    if (rulesFor("SessionEnd", env).includes("save")) {
      const { default: saveRecord }: RuleModule =
        await import("./rules/save.ts");
      saveRecord(raw, { env, event: "SessionEnd" });
    }
  } catch {
    // the skill is written and will be told; the record keeps what it had
  }
};

// The 90-day rule (plugin spec 10.5), after a run and at most once a day. It reads every
// session record, which a hook must not do on the way to a compaction.
const tidy = async (): Promise<void> => {
  try {
    if (retireDue()) {
      const { readRecords } = await import("../bin/commands/records.ts");
      retireUnused(readRecords());
    }
  } catch {
    // the next day's run tries again
  }
};

const main = async (): Promise<void> => {
  if (!env.HOME) {
    return;
  }
  const event = readEvent();
  if (!event) {
    return;
  }
  const lock = lockPath(event.session);
  // The rule took the lock before it started this process. Run by hand, the worker takes it.
  if (process.argv[3] !== "--locked" && !takeLock(lock)) {
    return log(event, { result: "busy" });
  }
  // It ends itself whatever is still open, with the lock removed: two calls, each with its own timer.
  setTimeout(
    () => {
      releaseLock(lock);
      process.exit(0);
    },
    WAIT_MS + 2 * TIMEOUT_MS + HARD_STOP_MS
  ).unref();
  try {
    await sleep(WAIT_MS);
    const outcome = await learn(event).catch((error: unknown): Outcome => ({
      result: "failed",
      detail: `worker error: ${String(errorName(error))}`,
    }));
    log(event, moveMarker(event.session, outcome));
    ledgerRun(event, outcome);
    if (
      ["new", "updated"].includes(outcome.result) &&
      at(event.raw, "hook_event_name") === "SessionEnd"
    ) {
      await recordAgain(event);
    }
    await tidy();
  } finally {
    releaseLock(lock);
  }
};

// nothing to tell and nobody to tell it to
await main().catch(() => null);
process.exit(0);
