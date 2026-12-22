// save (Stop async, SessionEnd): write the session record that load reads next time
// (hooks spec 5.5, plugin spec 9). One file per session, rewritten each turn. No model
// call, no output. The learning worker runs it once more after it writes a skill at a
// session's end, so the record names what was learned.
import {
  existsSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { readLearn } from "../lib/learn-state.ts";
import { readPlan } from "../lib/plans.ts";
import { at, textOf } from "../lib/read.ts";
import { buildRecord } from "../lib/record.ts";
import {
  read,
  update,
  root,
  gitInfo,
  project,
  sessionKind,
  writeAtomic,
} from "../lib/state.ts";
import type { SessionState } from "../lib/state.ts";
import { readTranscript } from "../lib/transcript.ts";
import type { RuleRun } from "../lib/types.ts";

const RETENTION_DAYS = 30;
const DAY_MS = 86_400_000;
const HEADLESS = /^kind: headless$/mu;

// Removes headless records older than 30 days. Attended and bot records are kept, or
// search would have nothing to find. Runs at most once a day per project folder.
const prune = (dir: string, names: readonly string[]): void => {
  const marker = path.join(dir, ".pruned");
  if (
    Date.now() - (statSync(marker, { throwIfNoEntry: false })?.mtimeMs ?? 0) <
    DAY_MS
  ) {
    return;
  }
  const cutoff = new Date(Date.now() - RETENTION_DAYS * DAY_MS)
    .toISOString()
    .slice(0, 10);
  for (const name of names) {
    // the name starts with the session's date
    if (name.slice(0, 10) >= cutoff) {
      continue;
    }
    const file = path.join(dir, name);
    if (HEADLESS.test(readFileSync(file, "utf-8").slice(0, 400))) {
      unlinkSync(file);
    }
  }
  writeFileSync(marker, "");
};

// The end of the turn ends the grant a typed /ad:task set. The state is written only when
// there is a grant to remove. This registration is async, so a slow run can still be going
// when the person types the next /ad:task: a grant newer than this run is left alone.
// The merge grant of a typed /ad:task --merge ends the same way (design 7.1, decision 9).
const endGrant = (session: unknown, started: number): void => {
  const isOld = (setAt: string | null | undefined): boolean =>
    Boolean(setAt) && !(Date.parse(String(setAt)) > started);
  const hasOld = ({ taskGrant, mergeGrant }: SessionState): boolean =>
    isOld(taskGrant) || isOld(mergeGrant?.at);
  if (hasOld(read(session))) {
    update(session, (s) => ({
      ...s,
      taskGrant: isOld(s.taskGrant) ? null : s.taskGrant,
      mergeGrant: isOld(s.mergeGrant?.at) ? null : s.mergeGrant,
    }));
  }
};

const save: RuleRun = (input, { env, event }) => {
  const started = Date.now();
  const session = at(input, "session_id");
  // throws on a bad session id, before anything is written
  const state = read(session);
  const cwd = at(input, "cwd");
  const git = gitInfo(cwd);
  const transcript = readTranscript(at(input, "transcript_path"));
  const plan = state.activePlan ? readPlan(state.activePlan) : null;
  const now = new Date().toISOString();
  const start = transcript.start ?? now;

  const dir = path.join(root(), "sessions", project(textOf(cwd, "cwd")));
  const names = existsSync(dir)
    ? readdirSync(dir).filter((n) => n.endsWith(".md"))
    : [];
  const name =
    names.find((n) => n.endsWith(`-${String(session)}.md`)) ??
    `${textOf(start, "the first timestamp").slice(0, 10)}-${String(session)}.md`;

  writeAtomic(
    path.join(dir, name),
    buildRecord({
      session,
      kind: sessionKind(state, env),
      project: project(textOf(cwd, "cwd")),
      worktree: git?.root ?? cwd,
      branch: git?.branch ?? "",
      start,
      end: now,
      plan: plan?.file ?? "none",
      progress: plan ? `${plan.done}/${plan.total}` : "",
      prompts: transcript.prompts,
      verbs: state.verbs,
      changed: state.changed,
      checks: state.checks,
      rulings: state.rulings,
      notes: state.notes,
      summary: state.summary,
      skills: transcript.skills,
      // what learning wrote in this session, from its own file
      learned: readLearn(session, env).written,
      lastMessage:
        at(input, "last_assistant_message") ?? transcript.lastAssistant,
    })
  );
  prune(dir, names);
  if (event === "Stop") {
    endGrant(session, started);
  }
  return null;
};

export default save;
