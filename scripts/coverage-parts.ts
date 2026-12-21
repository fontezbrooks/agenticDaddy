// CI runs the tests in two halves, and checks the coverage limits on both together. Each half
// keeps the raw V8 coverage that Node writes into NODE_V8_COVERAGE. `trim` drops the scripts whose
// URL does not start with file: (Node's own modules, about nine tenths of the bytes), because
// Node's coverage drops them first too (lib/internal/test_runner/coverage.js, shouldSkipFileCoverage,
// v22.18.0), so the numbers stay the same. `copyParts` puts the halves into the folder Node's test
// runner reads in the check that merges them: see scripts/coverage-merge.ts.
import {
  constants,
  copyFileSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

// The names V8 gives its coverage files, as Node's test runner reads them.
const COVERAGE_FILE = /^coverage-\d+-\d+-\d+\.json$/u;

const coverageFiles = (folder: string): string[] => {
  const names = readdirSync(folder).filter((name) => COVERAGE_FILE.test(name));
  if (names.length === 0) {
    throw new Error(`${folder} holds no coverage file.`);
  }
  return names.map((name) => path.join(folder, name));
};

const isFileScript = (script: unknown): boolean =>
  typeof script === "object" &&
  script !== null &&
  "url" in script &&
  typeof script.url === "string" &&
  script.url.startsWith("file:");

const trimmed = (file: string): string => {
  const coverage: unknown = JSON.parse(readFileSync(file, "utf-8"));
  if (
    typeof coverage !== "object" ||
    coverage === null ||
    !("result" in coverage) ||
    !Array.isArray(coverage.result)
  ) {
    throw new Error(`${file} has no list of scripts.`);
  }
  return JSON.stringify({
    ...coverage,
    result: coverage.result.filter(isFileScript),
  });
};

/** Keeps only the file: scripts in each coverage file of `folder`. Returns how many files. */
export const trimFolder = (folder: string): number => {
  const files = coverageFiles(folder);
  for (const file of files) {
    writeFileSync(file, trimmed(file));
  }
  return files.length;
};

/** Copies each coverage file of each part into `into`. Returns how many files. */
export const copyParts = (
  parts: readonly string[],
  into: string | undefined
): number => {
  if (into === undefined || into === "") {
    throw new Error(
      "NODE_V8_COVERAGE is not set: run this under node --test --experimental-test-coverage."
    );
  }
  if (parts.length === 0) {
    throw new Error("There is no coverage folder to merge.");
  }
  const files = parts.flatMap(coverageFiles);
  for (const file of files) {
    copyFileSync(
      file,
      path.join(into, path.basename(file)),
      constants.COPYFILE_EXCL
    );
  }
  return files.length;
};

const main = (args: readonly string[]): number => {
  const [command, folder] = args;
  if (command !== "trim" || folder === undefined) {
    console.error("Usage: node scripts/coverage-parts.ts trim <folder>");
    return 1;
  }
  try {
    console.log(`Trimmed ${trimFolder(folder)} coverage files in ${folder}.`);
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
};

if (process.argv[1] === import.meta.filename) {
  process.exitCode = main(process.argv.slice(2));
}
