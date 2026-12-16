// Which rules run. Three switches, each an environment variable with a plugin option
// behind it (the option reaches a hook as CLAUDE_PLUGIN_OPTION_<NAME>, as in ecc's hook-flags.js).
//   AGENTICDADDY=off                          everything off
//   AGENTICDADDY_PROFILE=minimal|standard|observe   default standard
//   AGENTICDADDY_DISABLED=<id,id>             single rules off

const EVENT_RULES = {
  SessionStart: ['enhance', 'load'], // enhance prints nothing here
  PreToolUse: ['verb', 'guard'], // verb prints nothing here. It is first because an output of guard ends the run
  PostToolUse: ['edits', 'enhance'], // one registration each: enhance runs only for an answered question
  PostToolUseFailure: ['edits'],
  Stop: ['enhance', 'verify', 'tell', 'save', 'learn'],
  SessionEnd: ['save', 'learn'],
  PreCompact: ['learn'],
  UserPromptExpansion: ['verb'],
  UserPromptSubmit: ['who', 'verb', 'tell', 'enhance'], // who first: the others ask who is there
};

const MINIMAL = new Set(['load', 'guard', 'save', 'verb', 'learn', 'tell', 'who']);
const PROFILES = new Set(['minimal', 'standard', 'observe']);
const OFF_VALUES = new Set(['off', 'false', '0', 'no']);

const setting = (env, name, option) => env[name] ?? env[option];

export function profile(env = process.env) {
  const raw = String(setting(env, 'AGENTICDADDY_PROFILE', 'CLAUDE_PLUGIN_OPTION_PROFILE') ?? '').trim().toLowerCase();
  return PROFILES.has(raw) ? raw : 'standard';
}

// observe: the standard rules run, but guard, verify and enhance only log what they would have done.
export function isObserve(env = process.env) {
  return profile(env) === 'observe';
}

function isOff(env) {
  const raw = String(setting(env, 'AGENTICDADDY', 'CLAUDE_PLUGIN_OPTION_ENABLED') ?? '').trim().toLowerCase();
  return OFF_VALUES.has(raw);
}

// The rules a person switched off one by one.
export function disabled(env = process.env) {
  const raw = String(setting(env, 'AGENTICDADDY_DISABLED', 'CLAUDE_PLUGIN_OPTION_DISABLED') ?? '');
  return new Set(raw.split(',').map((id) => id.trim().toLowerCase()).filter(Boolean));
}

// The rules to run for an event, in order. `only` limits a registration to some rules
// (Stop has two registrations: one for enhance, verify and tell, one async for save and learn).
export function rulesFor(event, env = process.env, only = []) {
  if (isOff(env)) return [];
  const off = disabled(env);
  const minimal = profile(env) === 'minimal';
  return (EVENT_RULES[event] ?? [])
    .filter((rule) => only.length === 0 || only.includes(rule))
    .filter((rule) => !off.has(rule))
    .filter((rule) => !minimal || MINIMAL.has(rule));
}
