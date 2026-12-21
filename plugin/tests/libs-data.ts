// The samples and record builders that libs.test.ts and libs-2.test.ts share. Moved here, as
// they were, when the tests were split in two.
import { isRecord } from "../hooks/lib/read.ts";
import type { TranscriptRecord } from "../hooks/lib/transcript.ts";

// Samples written by hand. None is a real credential.
export const TOKENS = [
  "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
  "ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
  "gho_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
  "github_pat_11ABCDEFG0aBcDeFgHiJkL_mNoPqRsTuVwXyZ0123456789",
  "glpat-AbCdEfGhIjKlMnOpQrSt",
  "npm_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
  "AKIAIOSFODNN7EXAMPLE",
  "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk",
  "xoxb-123456789012-123456789012-AbCdEfGhIjKlMnOpQrStUvWx",
] as const;

/** Every field of a record, so a test changes only the one it is about. */
export const FIELDS: Readonly<Record<string, unknown>> = {
  session: "abc-123",
  kind: "bot",
  project: "agenticDaddy",
  worktree: "/Users/dev/agenticDaddy",
  branch: "feat/x",
  start: "2026-12-10T10:00:00.000Z",
  end: "2026-12-10T11:30:00.000Z",
  plan: "/Users/dev/.claude/agenticdaddy/plans/p/2026-12-10-x.md",
  progress: "2/5",
  prompts: ["first prompt here", "second"],
  verbs: [{ verb: "task", args: "do the thing" }],
  changed: ["/Users/dev/agenticDaddy/src/a.ts"],
  checks: [{ command: "npm test", exit: 1 }],
  rulings: ["picked A over B"],
  notes: ["note one"],
  summary: "did things",
  skills: ["learned-foo", "learned-foo", "ad:ping"],
  lastMessage: "All done.\nShould I also update the docs?\nNo more.",
};

export const userLine = (
  text: unknown,
  extra: Readonly<Record<string, unknown>> = {}
): string =>
  JSON.stringify({
    type: "user",
    ...extra,
    message: { role: "user", content: text },
  });

export const texts = (records: readonly TranscriptRecord[]): string[] =>
  records.flatMap((r) => {
    const content = isRecord(r.message) ? r.message.content : undefined;
    return r.type === "user" &&
      typeof content === "string" &&
      !r.isCompactSummary
      ? [content]
      : [];
  });

export const call = (
  id: string,
  name: string,
  input: Readonly<Record<string, unknown>>
) => ({
  type: "assistant",
  message: { content: [{ type: "tool_use", id, name, input }] },
});

export const result = (
  id: string,
  content: unknown,
  extra: Readonly<Record<string, unknown>> = {}
) => ({
  type: "user",
  message: {
    content: [{ type: "tool_result", tool_use_id: id, content, ...extra }],
  },
});

export const NOTHING_LEFT_OUT = {
  step: 0,
  fields: 0,
  characters: 0,
  entries: 0,
};
