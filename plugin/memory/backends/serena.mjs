// The default backend: Serena's own memory files, read and written directly, so it
// works in a hook and when the Serena server is not running (plugin spec 8.2).
//   project scope  <repo>/.serena/memories/         when the repo has a .serena folder
//                  ~/.serena/memories/global/ad/projects/<project>/   when it has none
//   global scope   ~/.serena/memories/global/
// agenticDaddy writes only under ad/, so it never touches a memory a person or sc:save
// wrote. It reads, lists and searches all of them. It never creates .serena in a repo.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileStore, backend } from '../store.mjs';

const OURS = 'ad/';
const FALLBACK = 'ad/projects/';

// Serena can keep a project's data folder somewhere else (serena_config.yml,
// project_serena_folder_location, placeholders $projectDir and $projectFolderName).
function projectSerenaFolder(home, repoRoot, projectName) {
  let template = '$projectDir/.serena';
  try {
    const line = readFileSync(join(home, '.serena', 'serena_config.yml'), 'utf8').match(/^project_serena_folder_location:\s*(.+)$/m);
    if (line) template = line[1].trim().replace(/^["']|["']$/g, '');
  } catch {
    // no config: Serena's default
  }
  return template.replaceAll('$projectDir', repoRoot).replaceAll('$projectFolderName', projectName);
}

export function create({ home, project, repoRoot, cwd }) {
  const globalDir = join(home, '.serena', 'memories', 'global');
  const serenaFolder = projectSerenaFolder(home, repoRoot ?? cwd, project);
  const ours = (key) => key.startsWith(OURS);
  return backend('serena', {
    project: existsSync(serenaFolder)
      ? fileStore(join(serenaFolder, 'memories'), { writable: ours })
      : fileStore(join(globalDir, FALLBACK, project), { writable: ours, prefix: OURS }),
    global: fileStore(globalDir, { writable: ours, hidden: (key) => key.startsWith(FALLBACK) }),
  });
}
