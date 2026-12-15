// ad.mjs learn save | list | forget (plugin spec 6.12). `save` is the second door to the one
// function that writes a learned skill: it runs saveLearned(), the same checks the worker
// runs. `forget` moves a skill to the archive. Nothing here deletes anything.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { saveLearned, listLearned, uses, isOurs, archive, lockPath, takeLock, releaseLock, announceDir, ORIGIN } from '../../hooks/lib/learned.mjs';
import { readRecords } from './records.mjs';
import { context, refuse, stdin, UsageError, EXIT } from './context.mjs';

const USAGE = [
  'Usage: ad.mjs learn save            the fields as JSON on standard input: name, description, scope, problem, solution, example, when_to_use, updates',
  '       ad.mjs learn list',
  '       ad.mjs learn forget <name>',
].join('\n');

function save(ctx) {
  if (ctx.positionals.length !== 1) throw new UsageError(USAGE);
  let fields;
  try {
    fields = JSON.parse(stdin());
  } catch {
    throw new UsageError(`The fields on standard input are not JSON.\n${USAGE}`);
  }
  if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) throw new UsageError(`The fields on standard input are not a JSON object.\n${USAGE}`);
  if (!ctx.session) return refuse('No session id, so the skill can\'t be counted against this session. Nothing was written.');
  // The worker holds this lock while it runs for this session. The two never write at once.
  const lock = lockPath(ctx.session);
  if (!takeLock(lock)) return refuse('A learning run for this session is going on right now. Nothing was written. Try again in a minute.');
  try {
    const done = saveLearned(fields, { session: ctx.session, project: ctx.project });
    if (done.result !== 'new' && done.result !== 'updated') return refuse(`Not saved: ${done.reason}. Nothing was written.`);
    console.log(`Learned (${done.result}): ${done.name}\n${done.path}\nTo remove it: /ad:learn forget ${done.name}`);
    return EXIT.ok;
  } finally {
    releaseLock(lock);
  }
}

function list(ctx) {
  if (ctx.positionals.length !== 1) throw new UsageError(USAGE);
  const skills = listLearned().filter((skill) => skill.origin === ORIGIN);
  if (skills.length === 0) {
    console.log('Learned: none');
    return EXIT.ok;
  }
  const used = uses(readRecords());
  for (const skill of skills) {
    const use = used.get(skill.name);
    console.log([
      skill.name,
      skill.scope,
      `learned ${skill.learned}${skill.revisedOn ? `, revised ${skill.revisedOn}` : ''}`,
      use ? `used ${use.count} ${use.count === 1 ? 'time' : 'times'}, last ${use.last}` : 'never used',
      ...(existsSync(join(announceDir(), skill.name)) ? ['new'] : []), // not yet named at a session start
    ].join('  '));
  }
  return EXIT.ok;
}

function forget(ctx) {
  if (ctx.positionals.length !== 2) throw new UsageError(USAGE);
  const given = ctx.positionals[1];
  const name = given.startsWith('learned-') ? given : `learned-${given}`;
  if (!isOurs(name)) return refuse(`${given} is not a learned skill agenticDaddy wrote. Nothing was moved. See: ad.mjs learn list`);
  try {
    console.log(`Forgot ${name}. It was moved, not deleted: ${archive(name)}`);
    return EXIT.ok;
  } catch (error) {
    return refuse(`${name} could not be moved: ${error.code ?? error.message}. It is where it was.`);
  }
}

const SUBCOMMANDS = { save, list, forget };

export default function learn(_name, args) {
  const ctx = context(args);
  if (!Object.hasOwn(SUBCOMMANDS, ctx.positionals[0] ?? '')) throw new UsageError(USAGE);
  return SUBCOMMANDS[ctx.positionals[0]](ctx);
}
