// The rules of the TypeScript port that tsc does not enforce (spec "TypeScript port", "The
// rules"): no `any`, no cast but `as const`, no `!` that says "not null", and no comment that
// switches the checker off. `bun run typecheck` runs it over the files tsconfig.json names; it
// prints one line per finding and exits 1 when there is one.
import path from "node:path";

import ts from "typescript";

export interface Finding {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly rule: string;
}

// How tsc itself reads these comments: the word may follow the comment's opening, or the `*` of a
// line inside a block comment.
const SWITCH_OFF =
  /^\s*(?:\/\/+|\/\*+|\*+)?\s*@ts-(?:ignore|expect-error|nocheck)\b/u;

const ruleOf = (node: ts.Node): string | null => {
  if (node.kind === ts.SyntaxKind.AnyKeyword) {
    return "any";
  }
  if (
    (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) &&
    !ts.isConstTypeReference(node.type)
  ) {
    return "cast";
  }
  if (ts.isNonNullExpression(node)) {
    return "non-null assertion";
  }
  return null;
};

const isSwitchOff = (comment: string): boolean =>
  comment.split("\n").some((line) => SWITCH_OFF.test(line));

/** The findings in one file's text, in the order they stand. */
export const findingsIn = (file: string, text: string): Finding[] => {
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  const at = (position: number, rule: string): Finding => {
    const { line, character } = source.getLineAndCharacterOfPosition(position);
    return { column: character + 1, file, line: line + 1, rule };
  };
  const found: Finding[] = [];
  // Every comment stands before or after a token, and the end of the file is a token too.
  const comments = new Map<number, ts.CommentRange>();
  const visit = (node: ts.Node): void => {
    const rule = ruleOf(node);
    if (rule !== null) {
      found.push(at(node.getStart(source), rule));
    }
    const near = [
      ...(ts.getLeadingCommentRanges(text, node.pos) ?? []),
      ...(ts.getTrailingCommentRanges(text, node.end) ?? []),
    ];
    for (const range of near) {
      comments.set(range.pos, range);
    }
    for (const child of node.getChildren(source)) {
      visit(child);
    }
  };
  visit(source);
  for (const range of comments.values()) {
    if (isSwitchOff(text.slice(range.pos, range.end))) {
      found.push(at(range.pos, "switch-off comment"));
    }
  }
  return found.toSorted((a, b) => a.line - b.line || a.column - b.column);
};

/** The files tsconfig.json names, found from `folder` upward. */
export const projectFiles = (folder: string): string[] => {
  const config = ts.findConfigFile(folder, ts.sys.fileExists);
  if (config === undefined) {
    throw new Error(`No tsconfig.json in ${folder} or above it.`);
  }
  const read = ts.readConfigFile(config, ts.sys.readFile);
  if (read.error !== undefined) {
    throw new Error(
      ts.flattenDiagnosticMessageText(read.error.messageText, "\n")
    );
  }
  return ts.parseJsonConfigFileContent(
    read.config,
    ts.sys,
    path.dirname(config)
  ).fileNames;
};

const main = (): number => {
  const folder = process.cwd();
  const findings = projectFiles(folder).flatMap((file) =>
    findingsIn(path.relative(folder, file), ts.sys.readFile(file) ?? "")
  );
  for (const { file, line, column, rule } of findings) {
    console.error(`${file}:${line}:${column} ${rule}`);
  }
  console.log(
    `type rules: ${findings.length} finding${findings.length === 1 ? "" : "s"}.`
  );
  return findings.length === 0 ? 0 : 1;
};

if (process.argv[1] === import.meta.filename) {
  process.exitCode = main();
}
