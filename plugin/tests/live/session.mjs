// One headless Claude Code session in a scratch repo, for the live tests. The plugin is a copy of
// this workspace's, whose hooks and ad.mjs use a temporary HOME: the login stays the person's, and
// nothing is written in their ~/.claude, no transcript either. No settings, plugins or MCP servers of theirs load.
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PLUGIN, tmp } from '../helpers.mjs';

// What this process got from the session that started it. A child must not take it for its own.
const INHERITED = /^(?:CLAUDE|ORCA|AGENTICDADDY|ECC|ANTHROPIC)/;
const TIMEOUT_MS = 6 * 60 * 1000;

export function pluginCopy(home) {
  const dir = join(tmp('ad-live-plugin-'), 'plugin');
  cpSync(PLUGIN, dir, { recursive: true, filter: (path) => !path.startsWith(join(PLUGIN, 'tests')) });
  const hooks = join(dir, 'hooks', 'hooks.json');
  writeFileSync(hooks, readFileSync(hooks, 'utf8').replaceAll('"command": "node ', `"command": "HOME='${home}' node `));
  const [cli, main] = [join(dir, 'bin', 'ad.mjs'), join(dir, 'bin', 'ad-main.mjs')];
  renameSync(cli, main);
  writeFileSync(cli, `#!/bin/sh\nHOME='${home}' exec node '${main}' "$@"\n`);
  chmodSync(cli, 0o755);
  return dir;
}

export const gitStatus = (cwd) => spawnSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8' }).stdout.trim();

// Sends the messages one after the other. Returns { turns: [{ text, tools, git }], cost }, where a
// tool is { name, input, result, isError } and `git` is what git status said when the turn ended.
export function runSession({ cwd, plugin, messages, session, model, usd, maxTurns }) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !INHERITED.test(name)));
  const args = [
    '-p', '--model', model, '--setting-sources', '', '--strict-mcp-config', '--session-id', session, '--no-session-persistence',
    '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--max-budget-usd', String(usd),
    '--permission-mode', 'acceptEdits', '--allowedTools', 'Bash,Edit,Write,Read,Grep,Glob,Skill',
    ...(maxTurns ? ['--max-turns', String(maxTurns)] : []), ...(plugin ? ['--plugin-dir', plugin] : []),
  ];
  return new Promise((resolve) => {
    // Attended, because that is how the owner uses it. Learning is off: it would be a paid run of its own.
    const child = spawn('claude', args, { cwd, env: { ...env, AGENTICDADDY_KIND: 'attended', AGENTICDADDY_DISABLED: 'learn', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' }, stdio: ['pipe', 'pipe', 'ignore'] });
    const turns = [];
    let cost = 0;
    let rest = '';
    const send = () => {
      child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: messages[turns.length] } })}\n`);
      turns.push({ text: '', tools: [], git: '' });
    };
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);
    const onEvent = (event) => {
      const turn = turns.at(-1);
      const blocks = Array.isArray(event.message?.content) ? event.message.content : [];
      for (const block of blocks) {
        if (event.type === 'assistant' && block.type === 'text') turn.text += `${block.text}\n`;
        if (event.type === 'assistant' && block.type === 'tool_use') turn.tools.push({ id: block.id, name: block.name, input: block.input });
        const tool = block.type === 'tool_result' && turn.tools.find(({ id }) => id === block.tool_use_id);
        if (tool) Object.assign(tool, { isError: Boolean(block.is_error), result: typeof block.content === 'string' ? block.content : JSON.stringify(block.content) });
      }
      if (event.type !== 'result') return;
      cost = event.total_cost_usd ?? cost; // the session's total so far
      turn.end = event.subtype;
      turn.git = gitStatus(cwd);
      if (event.subtype === 'success' && turns.length < messages.length) send();
      else child.stdin.end();
    };
    child.stdout.on('data', (chunk) => {
      rest += chunk;
      const lines = rest.split('\n');
      rest = lines.pop();
      for (const line of lines) {
        try {
          onEvent(JSON.parse(line));
        } catch {
          // not an event
        }
      }
    });
    child.on('error', (error) => resolve({ turns, cost, error: error.message }));
    child.on('close', () => {
      clearTimeout(timer);
      resolve({ turns, cost });
    });
    send();
  });
}
