// The default backend: Serena's own memory files, read and written directly, so it
// works in a hook and when the Serena server is not running (plugin spec 8.2).
//   project scope  <repo>/.serena/memories/         when the worktree, or else the main checkout, has a .serena folder
//                  ~/.serena/memories/global/ad/projects/<project>/   when it has none
//   global scope   ~/.serena/memories/global/
// agenticDaddy writes only under ad/, so it never touches a memory a person or sc:save
// wrote. It reads, lists and searches all of them. It never creates .serena in a repo.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { OURS, backend, fileStore } from "../store.ts";
import type { BackendPlace, MemoryBackend } from "../store.ts";

const FALLBACK = `${OURS}projects/`;
const FOLDER_LINE = /^project_serena_folder_location:\s*(?<template>.+)$/mu;
const QUOTES = /^["']|["']$/gu;

const ours = (key: string): boolean => key.startsWith(OURS);

// Serena can keep a project's data folder somewhere else (serena_config.yml,
// project_serena_folder_location, placeholders $projectDir and $projectFolderName).
const projectSerenaFolder = (
  home: string,
  repoRoot: string,
  projectName: string
): string => {
  let template = "$projectDir/.serena";
  try {
    const found = readFileSync(
      path.join(home, ".serena", "serena_config.yml"),
      "utf-8"
    ).match(FOLDER_LINE)?.groups?.template;
    if (found !== undefined) {
      template = found.trim().replaceAll(QUOTES, "");
    }
  } catch {
    // no config: Serena's default
  }
  return template
    .replaceAll("$projectDir", repoRoot)
    .replaceAll("$projectFolderName", projectName);
};

export const create = ({
  home,
  project,
  repoRoot,
  mainRoot,
  cwd,
}: BackendPlace): MemoryBackend => {
  const globalDir = path.join(home, ".serena", "memories", "global");
  // This worktree's own Serena folder first, then the main checkout's, so a linked worktree
  // with none of its own shares the project's memories instead of splitting them.
  const candidates = [repoRoot ?? cwd, mainRoot]
    .filter((root): root is string => Boolean(root))
    .map((root) => projectSerenaFolder(home, root, project));
  const serenaFolder =
    candidates.find((folder) => existsSync(folder)) ?? candidates[0];
  return backend("serena", {
    project:
      serenaFolder !== undefined && existsSync(serenaFolder)
        ? fileStore(path.join(serenaFolder, "memories"), { writable: ours })
        : fileStore(path.join(globalDir, FALLBACK, project), {
            writable: ours,
            prefix: OURS,
          }),
    global: fileStore(globalDir, {
      writable: ours,
      hidden: (key) => key.startsWith(FALLBACK),
    }),
  });
};
