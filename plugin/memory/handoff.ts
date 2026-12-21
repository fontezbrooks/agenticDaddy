// The memory key of the handoff /ad:save writes: one per branch, because worktrees of one repo
// share a store, and one key for all let the last one to save replace the others' next steps.
//   on a branch         ad/handoff/<branch>                       the folders of feat/x stay
//   on a detached HEAD  ad/handoff/HEAD/<worktree folder>-<hash>  the commit would be a new key each time
//   outside a repo      ad/handoff
// ponytail: the handoff of a merged branch stays until somebody removes the file. load names the
// five newest. Clean up with the branch if the folder ever gets in the way.
import { createHash } from "node:crypto";
import path from "node:path";

import { branchName, gitInfo } from "../hooks/lib/state.ts";
import { OURS, isKey } from "./store.ts";

const HANDOFF = `${OURS}handoff`;
// a file name has 255 bytes, and the store adds an ending to it
const MAX_SEGMENT = 200;
const NOT_IN_A_KEY = /[^A-Za-z0-9._-]+/gu;
const LEADING_DOTS = /^\.+/u;

export const isHandoff = (key: string): boolean =>
  key === HANDOFF || key.startsWith(`${HANDOFF}/`);

const hash = (text: string): string =>
  createHash("sha256").update(text).digest("hex").slice(0, 8);
const cleaned = (name: string): string =>
  name
    .split("/")
    .map(
      (part) =>
        part
          .replaceAll(NOT_IN_A_KEY, "-")
          .replace(LEADING_DOTS, "")
          .slice(0, MAX_SEGMENT) || "-"
    )
    .join("/");

// Git allows characters in a branch name that a memory key has not. The hash keeps two such names apart.
const named = (branch: string): string =>
  isKey(branch) && branch.split("/").every((part) => part.length <= MAX_SEGMENT)
    ? branch
    : `${cleaned(branch)}-${hash(branch)}`;

export const handoffKey = (cwd: string): string => {
  const git = gitInfo(cwd);
  if (!git) {
    return HANDOFF;
  }
  const branch = branchName(cwd);
  const place =
    branch === null
      ? `HEAD/${cleaned(path.basename(git.root))}-${hash(git.root)}`
      : named(branch);
  return `${HANDOFF}/${place}`;
};
