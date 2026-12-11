// Reads the transcript Claude Code writes (JSONL). Phase 5 adds reading from an offset.
import { readFileSync } from 'node:fs';

const MAX_PROMPTS = 30;
const PROMPT_LENGTH = 200;
// Text the harness puts in a user record that nobody typed.
const NOT_TYPED = /^<(local-command-|system-reminder|task-notification|bash-|user-prompt-submit-hook)/;

// A typed slash command is stored as <command-name>/ad:task</command-name><command-args>x</command-args>.
function typedText(content) {
  const text = typeof content === 'string' ? content : null;
  if (text === null) return null; // an array is a tool result or a skill expansion
  const command = text.match(/<command-name>([^<]+)<\/command-name>/);
  if (command) {
    const args = text.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1] ?? '';
    return `${command[1]} ${args}`.trim();
  }
  return NOT_TYPED.test(text) ? null : text;
}

export function readTranscript(path) {
  const result = { prompts: [], skills: [], lastAssistant: '', start: null, end: null };
  let lines;
  try {
    lines = readFileSync(path, 'utf8').split('\n');
  } catch {
    return result;
  }
  for (const line of lines) {
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (!record || record.isSidechain) continue;
    if (record.timestamp) {
      result.start ??= record.timestamp;
      result.end = record.timestamp;
    }
    const content = record.message?.content;
    if (record.type === 'user' && !record.isMeta && !record.isCompactSummary) {
      const text = typedText(content);
      if (text && result.prompts.length < MAX_PROMPTS) result.prompts.push(text.slice(0, PROMPT_LENGTH));
    } else if (record.type === 'assistant' && Array.isArray(content)) {
      for (const block of content) {
        if (block.type === 'tool_use' && block.name === 'Skill' && block.input?.skill) result.skills.push(block.input.skill);
        if (block.type === 'text' && block.text) result.lastAssistant = block.text;
      }
    }
  }
  return result;
}
