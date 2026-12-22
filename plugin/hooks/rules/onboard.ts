// onboard (UserPromptSubmit): at the first prompt of a session in a repository with no /ad:index map,
// or with a due mark beside it, one paragraph that asks the model to make the map before the request
// (spec "Index on first run"). A hook can't start a skill, so this rule only adds the text. It starts
// no process: it reads the session state, the git folder and the files beside the map's path.
// Silent: after it spoke once this session or once today for this repository, at a prompt nobody
// wrote (an Orca worker's brief counts as written), at /ad:index itself, outside a repository or in
// one with no commit, when a map is there with no due mark, and when the person said no for this
// repository (`ad.ts index no`). It blocks nothing, so it acts in profile observe too.
import { existsSync, readFileSync } from "node:fs";

import { mapPlace, readDue, shownWhy } from "../lib/index-map.ts";
import type { MapPlace } from "../lib/index-map.ts";
import { isWorkerBrief, typedByPerson, writerOf } from "../lib/prompt.ts";
import { at } from "../lib/read.ts";
import { read, sessionKind, update, writeAtomic } from "../lib/state.ts";
import type { RuleRun } from "../lib/types.ts";

const FIRST =
  'agenticDaddy: this is the first time agenticDaddy works in this repository, and it has no map. Before this request, run /ad:index first-run and make the map (its rule 4), whatever the size of the request: the "a file or two" case of its table does not apply to this run. Then do the request. If you enhance this prompt first, make the map after the enhanced prompt is shown, before the work starts.';
const TELL_PERSON =
  "In one line of your answer, tell the person the map was made, and that `ad.ts index no` stops this for this repository.";
const NAME_PATH = "Name the map's path in your last message.";
const INDEX = "ad:index";
const SLASH_COMMAND = /^\/(?<name>[\w:.-]+)(?:\s|$)/u;

const today = (): string => new Date().toISOString().slice(0, 10);

const offeredToday = (place: MapPlace): boolean => {
  try {
    return readFileSync(place.offered, "utf-8").trim() === today();
  } catch {
    return false;
  }
};

// The text for this repository, or null when it has a map and no due mark.
const textFor = (place: MapPlace, isAttended: boolean): string | null => {
  if (!existsSync(place.map)) {
    return `${FIRST} ${isAttended ? TELL_PERSON : NAME_PATH}`;
  }
  const due = readDue(place.due);
  if (due === null) {
    return null;
  }
  const why = shownWhy(due.why);
  return `agenticDaddy: the map of this repository is due to be made again${why ? ` (${why})` : ""}. Before this request, run /ad:index first-run. Then do the request.`;
};

const onboard: RuleRun = (input, { event, env }) => {
  const session = at(input, "session_id");
  // throws on a bad session id, and the dispatcher prints nothing
  const state = read(session);
  if (
    state.isIndexOffered ||
    (writerOf(input) === null && !isWorkerBrief(input))
  ) {
    return null;
  }
  const command = typedByPerson(at(input, "prompt")).match(SLASH_COMMAND)
    ?.groups?.name;
  const place = command === INDEX ? null : mapPlace(at(input, "cwd"), env);
  if (place === null || existsSync(place.no) || offeredToday(place)) {
    return null;
  }
  const text = textFor(place, sessionKind(state, env) === "attended");
  if (text === null) {
    return null;
  }
  update(session, (s) => ({ ...s, isIndexOffered: true }));
  writeAtomic(place.offered, `${today()}\n`);
  return {
    hookSpecificOutput: { hookEventName: event, additionalContext: text },
  };
};

export default onboard;
