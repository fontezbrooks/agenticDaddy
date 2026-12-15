// The memory key of the handoff /ad:save writes: one per branch, because worktrees of one repo
// share a store, and one key for all let the last one to save replace the others' next steps.
//   on a branch         ad/handoff/<branch>                       the folders of feat/x stay
//   on a detached HEAD  ad/handoff/HEAD/<worktree folder>-<hash>  the commit would be a new key each time
//   outside a repo      ad/handoff
// ponytail: the handoff of a merged branch stays until somebody removes the file. load names the
// five newest. Clean up with the branch if the folder ever gets in the way.
import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { gitInfo, branchName } from '../hooks/lib/state.mjs';
import { isKey, OURS } from './store.mjs';

const HANDOFF = `${OURS}handoff`;
const MAX_SEGMENT = 200; // a file name has 255 bytes, and the store adds an ending to it

export const isHandoff = (key) => key === HANDOFF || key.startsWith(`${HANDOFF}/`);

const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 8);
const cleaned = (name) => name.split('/').map((part) => part.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^\.+/, '').slice(0, MAX_SEGMENT) || '-').join('/');

// Git allows characters in a branch name that a memory key has not. The hash keeps two such names apart.
const named = (branch) => (isKey(branch) && branch.split('/').every((part) => part.length <= MAX_SEGMENT) ? branch : `${cleaned(branch)}-${hash(branch)}`);

export function handoffKey(cwd) {
  const git = gitInfo(cwd);
  if (!git) return HANDOFF;
  const branch = branchName(cwd);
  return `${HANDOFF}/${branch === null ? `HEAD/${cleaned(basename(git.root))}-${hash(git.root)}` : named(branch)}`;
}
