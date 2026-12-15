// ad.mjs note: rulings and notes that survive compaction and reach the session record
// (plugin spec 6.5, 6.8). A note lives in the session state, which the load rule reprints
// after compaction. A ruling also goes into the plan file, so the next session has it.
// --save is the one form that writes memory: the summary and the person's notes become the
// session record's summary and the branch's handoff (plugin spec 6.11, 8.4).
import { readFileSync } from 'node:fs';
import { update, writeAtomic } from '../../hooks/lib/state.mjs';
import { mask } from '../../hooks/lib/mask.mjs';
import { memory } from '../../memory/index.mjs';
import { handoffKey } from '../../memory/handoff.mjs';
import { context, findPlan, refuse, oneLine, stdin, UsageError, EXIT } from './context.mjs';

const TEXT_LENGTH = 300;
// load reprints every note after each compaction, so the list has to stay short.
const MAX_NOTES = 30;
const MAX_RULINGS = 50;

// The plan text with one line added at the end of its Rulings section.
function withRuling(text, line) {
  const lines = text.replace(/\n+$/, '').split('\n');
  const head = lines.findLastIndex((l) => /^Rulings:/.test(l));
  if (head < 0) return `${lines.join('\n')}\n\nRulings:\n${line}\n`;
  const next = lines.findIndex((l, i) => i > head && l.startsWith('#'));
  const end = next < 0 ? lines.length : next;
  const last = lines.findLastIndex((l, i) => i >= head && i < end && l.trim() !== '');
  lines.splice(last + 1, 0, line);
  return `${lines.join('\n')}\n`;
}

const TRIED = 'tried: ';
const USAGE = 'Usage: ad.mjs note [--ruling | --tried] "<text>", or ad.mjs note --list [--tried], or ad.mjs note --save with the text on standard input';

const SUMMARY_LENGTH = 1000;
// load prints 1,200 characters of the handoff: this line, one line break and the text.
const HANDOFF_LINE = 199;

// Where the handoff came from: a branch can be checked out in another worktree later, and any
// session can read it by its name. A long worktree path is cut from its start.
function handoffLine(ctx) {
  const at = new Date().toISOString();
  const line = (worktree) => `Saved ${at}. Branch ${ctx.git?.branch || 'none'}. Worktree ${worktree}. Session ${ctx.session}.`;
  const over = line(ctx.worktree).length - HANDOFF_LINE;
  return over <= 0 ? line(ctx.worktree) : line(`...${ctx.worktree.slice(over + 3)}`).slice(0, HANDOFF_LINE);
}

// The state first, then the handoff: if memory can't be written, the summary is still in the record.
async function save(ctx) {
  const { ruling, tried, list: listed } = ctx.values;
  if (ctx.positionals.length || ruling || tried || listed) throw new UsageError(USAGE);
  const text = mask(stdin().trim());
  if (text === '') throw new UsageError(USAGE);
  if (!ctx.session) return refuse('There is no session to save. Nothing was stored.');
  // The verb hook writes this list, and it fires only for a command a person typed.
  if (ctx.state.verbs.at(-1)?.verb !== 'save') return refuse('Only a person saves. `note --save` works after a typed /ad:save, and the newest typed verb in this session is not that. Nothing was stored.');
  if (text.length > SUMMARY_LENGTH) return refuse(`The text is ${text.length} characters. The limit is 1,000. Shorten the summary, never the notes. Nothing was stored.`);
  update(ctx.session, (s) => ({ ...s, summary: text }));
  try {
    const store = await memory({ cwd: process.cwd() });
    const key = handoffKey(process.cwd());
    await store.save({ scope: 'project', key, text: `${handoffLine(ctx)}\n${text}\n` });
    console.log(`Saved. ${key} (${store.name})`);
    return EXIT.ok;
  } catch (error) {
    return refuse(`The summary is in the session record. The handoff was not written: ${error.message}`);
  }
}

// Prints the session's notes, or only what --tried wrote. Always exits 0: the troubleshoot
// skill opens with this output, and a non-zero exit would replace the skill's text with an error.
function list(ctx) {
  const notes = ctx.state?.notes ?? [];
  const lines = ctx.values.tried ? notes.filter((n) => n.startsWith(TRIED)).map((n) => n.slice(TRIED.length)) : notes;
  const title = ctx.values.tried ? 'Tried:' : 'Notes:';
  console.log(lines.length ? [title, ...lines.map((line) => `- ${line}`)].join('\n') : `${title} none`);
  return EXIT.ok;
}

export default function note(_name, args) {
  const ctx = context(args, { ruling: { type: 'boolean' }, tried: { type: 'boolean' }, list: { type: 'boolean' }, save: { type: 'boolean' } });
  const { ruling, tried } = ctx.values;
  if (ctx.values.save) return save(ctx);
  if (ctx.values.list) {
    if (ruling || ctx.positionals.length) throw new UsageError(USAGE);
    return list(ctx);
  }
  const text = oneLine(ctx.positionals.join(' '), TEXT_LENGTH);
  if (text === '' || (ruling && tried)) throw new UsageError(USAGE);

  if (!ruling) {
    if (!ctx.session) return refuse('There is no session to keep the note in. Nothing was stored.');
    const entry = tried ? `${TRIED}${text}` : text;
    update(ctx.session, (s) => ({ ...s, notes: [...s.notes, entry].slice(-MAX_NOTES) }));
    console.log(`Noted: ${entry}`);
    return EXIT.ok;
  }

  const plan = findPlan(ctx);
  if (!plan && !ctx.session) return refuse('There is no plan and no session to keep the ruling in. Nothing was stored.');
  if (plan) writeAtomic(plan.file, withRuling(readFileSync(plan.file, 'utf8'), `- ${new Date().toISOString()} ${text}`));
  if (ctx.session) update(ctx.session, (s) => ({ ...s, rulings: [...s.rulings, text].slice(-MAX_RULINGS) }));
  console.log(`Ruling recorded${plan ? ` in ${plan.file}` : ' (no plan: session only)'}: ${text}`);
  return EXIT.ok;
}
