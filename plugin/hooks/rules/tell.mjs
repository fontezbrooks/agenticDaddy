// tell (UserPromptSubmit, Stop): say which skills learning made, once each, with the line that
// switches each one off. Nobody reviews a skill before it is saved, so this is how a person
// knows. It returns `systemMessage`, which Claude Code shows to the person and not to the
// model. It must run in a hook that is not async: an async hook's output is never shown
// (hooks reference).
// Which session tells: the one that learned it, while it is open and a person reads it. Else
// any session a person types in. Not a session's start: most sessions Orca starts are
// automations, and a notice printed there would be used up with nobody to read it.
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { read, update, gitInfo, kind } from '../lib/state.mjs';
import { noticesDir, listLearned, switchLine } from '../lib/learned.mjs';

const AT_ONCE = 5;
// After this long the session that learned it is not coming back: it was killed, or left open.
const STALE_MS = 24 * 60 * 60 * 1000;
// ponytail: the first words Orca gives a session it starts by itself. Its environment does not
// say so, and such a session looks like one a person types in. Use the environment when it does.
const AUTOMATION = /\bunattended Orca automation\b|^Below is a conversation log\b/;
const FROM_AN_AGENT = /^─{2,} ?From:/;

function notices(dir) {
  let files;
  try {
    files = readdirSync(dir).sort();
  } catch {
    return [];
  }
  return files.map((file) => {
    const path = join(dir, file);
    try {
      return { ...JSON.parse(readFileSync(path, 'utf8')), file: path };
    } catch {
      return { file: path };
    }
  });
}

// True when nobody reads the session that learned it, now or any more.
function isLeft({ session, at }) {
  if (!(Date.now() - Date.parse(at) < STALE_MS)) return true;
  const state = read(session);
  return state.kind !== 'attended' || state.ended || state.isAutomation;
}

// The learned skill a notice is about, or undefined when it was switched off or removed since.
const skillOf = (notice, env) => (typeof notice.path === 'string'
  ? listLearned(env, notice.place === 'project' ? dirname(notice.path) : undefined).find((skill) => skill.path === notice.path)
  : undefined);

// `--project` in the line means the repo of the session it is typed in. So a skill in a repo is told only there.
const isFromHere = (notice, cwd) => notice.place !== 'project' || dirname(notice.path) === join(gitInfo(cwd)?.root ?? '', '.claude', 'skills');

export default function tell(input, { event, env }) {
  const session = input.session_id;
  const state = read(session); // throws on a bad session id, and the dispatcher prints nothing
  if ((state.kind ?? kind(env)) !== 'attended') return null;
  const isPrompt = event === 'UserPromptSubmit';
  const prompt = isPrompt ? String(input.prompt ?? '') : '';
  const isAutomation = isPrompt ? AUTOMATION.test(prompt) : state.isAutomation;
  if (isAutomation !== state.isAutomation) update(session, (s) => ({ ...s, isAutomation }));
  if (isAutomation || FROM_AN_AGENT.test(prompt)) return null;

  const told = [];
  let isOwn = true;
  for (const notice of notices(noticesDir(env))) {
    const skill = skillOf(notice, env);
    if (skill && told.length === AT_ONCE) break;
    if (skill && !isFromHere(notice, input.cwd)) continue;
    if (skill && notice.session !== session && !(isPrompt && isLeft(notice))) continue;
    try {
      rmSync(notice.file); // the one that removes it tells it: two sessions can be here at once
    } catch {
      continue;
    }
    if (!skill) continue;
    isOwn &&= notice.session === session;
    told.push(`${notice.result === 'updated' ? 'Changed' : 'New'} skill ${skill.name}: ${skill.description}\n  To switch it off: ${switchLine('disable', skill)}`);
  }
  if (told.length === 0) return null;
  return { systemMessage: [`agenticDaddy learned from ${isOwn ? 'this' : 'an earlier'} session.`, ...told].join('\n') };
}
