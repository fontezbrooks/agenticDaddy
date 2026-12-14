// ad.mjs note: rulings and notes that survive compaction and reach the session record
// (plugin spec 6.5, 6.8). A note lives in the session state, which the load rule reprints
// after compaction. A ruling also goes into the plan file, so the next session has it.
import { readFileSync } from 'node:fs';
import { update, writeAtomic } from '../../hooks/lib/state.mjs';
import { context, findPlan, refuse, oneLine, UsageError, EXIT } from './context.mjs';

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
const USAGE = 'Usage: ad.mjs note [--ruling | --tried] "<text>", or ad.mjs note --list [--tried]';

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
  const ctx = context(args, { ruling: { type: 'boolean' }, tried: { type: 'boolean' }, list: { type: 'boolean' } });
  const { ruling, tried } = ctx.values;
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
