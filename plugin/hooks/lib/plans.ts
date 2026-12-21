// Plan files (plugin spec 6.4): read them, check their format, and change single lines.
// The load rule imports this module at every session start, so it reads nothing and
// starts nothing until a function is called. planLine() is the one place the plan line is made.
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import { root } from "./state.ts";

export const SIZES: readonly string[] = ["small", "standard", "large"];
const SMALL_TASKS = 3;
const SMALL_FILES = 5;
const STALE_DAYS = 7;
const DAY_MS = 86_400_000;

// oxlint-disable-next-line require-unicode-regexp -- i flag: with u, \b would also see ſ and K as word characters
const TASK_LINE = /^- \[(?<mark> |x)\] (?<id>T\d+)\b[ \t]*(?<title>.*)$/i;
const TEST_VALUES = new Set(["new", "changed", "none"]);
const EMPTY_WORDS = new Set(["", "n/a", "na", "none", "-"]);
const TRAILING_DOT = /\.$/u;
const HEADING = /^# /u;
const SECTION_END = /^(?:#|Goal:|Constraints:|Rulings:)/u;
const RULINGS = /^Rulings:/u;
const HEADING_START = /^#/u;
const LIST_ITEM = /^- /u;
const BACKTICKS = /`/gu;
const NOTE_AT_END = /\s*\([^)]*\)\s*$/u;
// oxlint-disable-next-line require-unicode-regexp -- i flag: with u, \b would also see ſ and K as word characters
const NONE_WORD = /^none\b/i;
const ONE_LINE_FRONT =
  /^(?<worktree>.*?)\s+branch:\s*(?<branch>.*?)(?:\s+design:\s*(?<design>.*))?$/u;
const DATED_NAME = /^(?<date>\d{4}-\d\d-\d\d)-/u;

// The fields a task's block may hold. Goal, Size and Red first are read and not required.
type FieldKey =
  | "files"
  | "change"
  | "test"
  | "catches"
  | "check"
  | "expected"
  | "reviewFocus"
  | "red"
  | "doneLine"
  | "goal"
  | "size"
  | "redFirst";

// Labels that start a field inside a task, in the order of the pattern.
const FIELDS: readonly (readonly [FieldKey, string])[] = [
  ["files", "Files"],
  ["change", "Change"],
  ["test", "Test"],
  ["catches", "Catches"],
  ["check", "Check"],
  ["expected", "Expected"],
  ["reviewFocus", "Review focus"],
  ["red", "Red"],
  ["doneLine", "Done"],
  ["goal", "Goal"],
  ["size", "Size"],
  ["redFirst", "Red first"],
];
const FIELD_LINE = new RegExp(
  `^\\s+(?<label>${FIELDS.map(([, label]) => label).join("|")}):[ \\t]*(?<value>.*)$`,
  "u"
);
const KEY_OF = new Map(FIELDS.map(([key, label]) => [label, key]));

export interface PlanFront {
  readonly status: string;
  readonly approved: string;
  readonly size: string;
  readonly worktree: string;
  readonly branch: string;
  readonly design: string;
}

// A task while its block is read: every field is text until the end, and `end` moves on.
interface TaskDraft {
  readonly id: string;
  readonly title: string;
  readonly done: boolean;
  readonly line: number;
  end: number;
  files: string;
  change: string;
  test: string;
  catches: string;
  check: string;
  expected: string;
  reviewFocus: string;
  red: string;
  doneLine: string;
  goal?: string;
  size?: string;
  redFirst?: string;
}

// A task of a parsed plan. `line` and `end` are the range of its block in the text's lines.
export type Task = Readonly<Omit<TaskDraft, "files">> & {
  readonly files: string[];
};

export interface Plan {
  readonly front: PlanFront;
  readonly title: string;
  readonly goal: string;
  readonly constraints: string;
  readonly tasks: Task[];
  readonly rulings: string[];
}

// What readPlan() sees in a plan file without parsing all of it.
export interface PlanSummary {
  readonly file: string;
  readonly status: string;
  readonly size: string;
  readonly worktree: string;
  readonly done: number;
  readonly total: number;
  readonly next: { readonly id: string; readonly title: string } | null;
  readonly mtime: number;
}

export const plansDir = (project: string): string =>
  path.join(root(), "plans", project);

const expandHome = (file: string): string => {
  if (!file.startsWith("~/")) {
    return file;
  }
  // HOME, two folders above root(), which throws when HOME is not set, as the path joined from nothing did.
  return path.join(path.dirname(path.dirname(root())), file.slice(2));
};
const isBlank = (value: unknown): boolean =>
  EMPTY_WORDS.has(
    String(value ?? "")
      .trim()
      .toLowerCase()
      .replace(TRAILING_DOT, "")
  );

interface Parts {
  readonly front: string[];
  readonly body: string[];
  readonly bodyStart: number;
}

// { front, body } as line arrays, or null when the text has no front matter.
const split = (text: unknown): Parts | null => {
  const lines = String(text).split("\n");
  const end = lines[0] === "---" ? lines.indexOf("---", 1) : -1;
  return end < 0
    ? null
    : {
        front: lines.slice(1, end),
        body: lines.slice(end + 1),
        bodyStart: end + 1,
      };
};

const frontFields = (front: readonly string[]): PlanFront => {
  const value = (name: string): string =>
    front
      .find((line) => line.startsWith(`${name}:`))
      ?.slice(name.length + 1)
      .trim() ?? "";
  // plan new writes one field per line. The spec's older form has three on the worktree line.
  const oneLine = value("worktree").match(ONE_LINE_FRONT)?.groups;
  return {
    status: value("status"),
    approved: value("approved"),
    size: value("size"),
    worktree: oneLine ? (oneLine.worktree ?? "") : value("worktree"),
    branch: oneLine ? (oneLine.branch ?? "") : value("branch"),
    design: oneLine ? (oneLine.design ?? "") : value("design"),
  };
};

// "Test: new   Catches: ..." and "Check: <command>   Expected: ..." share a line.
const PAIRS: Partial<Record<FieldKey, readonly [FieldKey, RegExp]>> = {
  test: ["catches", /\s*Catches:\s*/u],
  check: ["expected", /\s+Expected:\s*/u],
};

// Puts one line of a task's block into the task. Returns the field later lines continue.
const readField = (
  task: TaskDraft,
  line: string,
  current: FieldKey | null
): FieldKey | null => {
  const field = line.match(FIELD_LINE)?.groups;
  const key = KEY_OF.get(field?.label ?? "");
  const value = field?.value ?? "";
  if (key === undefined) {
    if (current) {
      task[current] = `${task[current]}\n${line.trim()}`.trim();
    }
    return current;
  }
  const pair = PAIRS[key];
  const at = pair ? value.search(pair[1]) : -1;
  if (!pair || at < 0) {
    task[key] = value.trim();
    return key;
  }
  task[key] = value.slice(0, at).trim();
  task[pair[0]] = value.slice(at).replace(pair[1], "").trim();
  return pair[0];
};

const newTask = (head: Record<string, string>, line: number): TaskDraft => ({
  id: (head.id ?? "").toUpperCase(),
  title: (head.title ?? "").trim(),
  done: head.mark !== " ",
  line,
  end: line + 1,
  files: "",
  change: "",
  test: "",
  catches: "",
  check: "",
  expected: "",
  reviewFocus: "",
  red: "",
  doneLine: "",
});

const finished = (task: TaskDraft): Task => ({
  ...task,
  test: task.test.toLowerCase(),
  files: task.files
    .split(",")
    .map((file) =>
      file.replaceAll(BACKTICKS, "").replace(NOTE_AT_END, "").trim()
    )
    .filter((file) => file !== "" && !NONE_WORD.test(file)),
});

// The tasks and rulings of a plan's body. `offset` is the line the body starts at.
const readBody = (
  body: readonly string[],
  offset: number
): { tasks: TaskDraft[]; rulings: string[] } => {
  const tasks: TaskDraft[] = [];
  const rulings: string[] = [];
  let task: TaskDraft | null = null;
  let key: FieldKey | null = null;
  let inRulings = false;
  for (const [i, line] of body.entries()) {
    const head = line.match(TASK_LINE)?.groups;
    if (head) {
      task = newTask(head, offset + i);
      tasks.push(task);
      key = null;
      inRulings = false;
    } else if (RULINGS.test(line)) {
      task = null;
      inRulings = true;
    } else if (HEADING_START.test(line)) {
      task = null;
      inRulings = false;
    } else if (inRulings) {
      if (LIST_ITEM.test(line)) {
        rulings.push(line.slice(2).trim());
      }
    } else if (task && line.trim() !== "") {
      task.end = offset + i + 1;
      key = readField(task, line, key);
    }
  }
  return { tasks, rulings };
};

// The whole plan: { front, title, goal, constraints, tasks, rulings }. Lenient: a missing
// part comes back empty, and validatePlan says what is wrong. Each task carries `line` and
// `end`, the range of its block in the text's lines, for the commands that write into it.
export const parsePlan = (text: unknown): Plan => {
  const parts = split(text);
  const body = parts ? parts.body : String(text).split("\n");
  const offset = parts ? parts.bodyStart : 0;
  const first = (pattern: RegExp): string =>
    body
      .find((line) => pattern.test(line))
      ?.replace(pattern, "")
      .trim() ?? "";
  // "Goal:" or "Constraints:" and the lines under it, up to a blank line, a task or a heading.
  const section = (label: string): string => {
    const at = body.findIndex((line) => line.startsWith(`${label}:`));
    if (at === -1) {
      return "";
    }
    const stop = body.findIndex(
      (line, i) =>
        i > at &&
        (line.trim() === "" || TASK_LINE.test(line) || SECTION_END.test(line))
    );
    return [
      (body[at] ?? "").slice(label.length + 1),
      ...body.slice(at + 1, stop === -1 ? body.length : stop),
    ]
      .map((line) => line.trim())
      .filter(Boolean)
      .join("\n");
  };
  const { tasks, rulings } = readBody(body, offset);
  return {
    front: frontFields(parts?.front ?? []),
    title: first(HEADING),
    goal: section("Goal"),
    constraints: section("Constraints"),
    tasks: tasks.map(finished),
    rulings,
  };
};

// What is wrong with one task, one line per problem.
const taskProblems = (task: Task): string[] => {
  const problems: string[] = [];
  if (task.files.length === 0) {
    problems.push(`${task.id} has no "Files:".`);
  }
  if (!task.change) {
    problems.push(`${task.id} has no "Change:".`);
  }
  if (!TEST_VALUES.has(task.test)) {
    problems.push(
      `${task.id} needs "Test: new", "Test: changed" or "Test: none".`
    );
  } else if (task.test !== "none" && isBlank(task.catches)) {
    problems.push(
      `${task.id} is "Test: ${task.test}" and its "Catches:" is empty. Name the production change that should make the test fail.`
    );
  }
  if (isBlank(task.check)) {
    problems.push(
      `${task.id} has no "Check:" command. Every task needs one command that exits 0 only when the task is done. For work with no test, the command checks that the evidence exists.`
    );
  }
  if (!task.expected) {
    problems.push(`${task.id} has no "Expected:" after its Check.`);
  }
  if (!task.reviewFocus) {
    problems.push(`${task.id} has no "Review focus:".`);
  }
  return problems;
};

// What is wrong with a plan, one line per problem. An empty list means it can be written.
export const validatePlan = (
  plan: Pick<Plan, "title" | "goal" | "constraints" | "tasks">,
  size?: string
): string[] => {
  const problems: string[] = [];
  if (!plan.title) {
    problems.push('The plan has no title line ("# <title>").');
  }
  if (!plan.goal) {
    problems.push('The plan has no "Goal:" line.');
  }
  if (!plan.constraints) {
    problems.push('The plan has no "Constraints:" line.');
  }
  if (plan.tasks.length === 0) {
    problems.push(
      'The plan has no tasks. A task line looks like "- [ ] T1 <title>".'
    );
  }
  const seen = new Set<string>();
  for (const task of plan.tasks) {
    if (seen.has(task.id)) {
      problems.push(`${task.id} is used more than once.`);
    }
    seen.add(task.id);
    problems.push(...taskProblems(task));
  }
  if (size === "small") {
    const files = new Set(plan.tasks.flatMap((task) => task.files));
    if (plan.tasks.length > SMALL_TASKS) {
      problems.push(
        `A small plan has at most ${SMALL_TASKS} tasks. This one has ${plan.tasks.length}: use --size standard.`
      );
    }
    if (files.size > SMALL_FILES) {
      problems.push(
        `A small plan touches at most ${SMALL_FILES} files. This one names ${files.size}: use --size standard.`
      );
    }
  }
  return problems;
};

// What readPlan() returns for a file with front matter.
const summaryOf = (file: string, parts: Parts): PlanSummary => {
  const front = frontFields(parts.front);
  const tasks = parts.body.flatMap((line) => {
    const head = line.match(TASK_LINE)?.groups;
    return head ? [head] : [];
  });
  const open = tasks.filter((head) => head.mark === " ");
  const [next] = open;
  return {
    file,
    status: front.status,
    size: front.size,
    worktree: expandHome(front.worktree),
    done: tasks.length - open.length,
    total: tasks.length,
    next: next
      ? {
          id: (next.id ?? "").toUpperCase(),
          title: (next.title ?? "").trim(),
        }
      : null,
    mtime: statSync(file).mtimeMs,
  };
};

// { file, status, size, worktree, done, total, next, mtime } or null when the file is not a plan.
// A light scan, not parsePlan: load, save and verb call this for every plan in the folder.
export const readPlan = (file: string): PlanSummary | null => {
  let text: string;
  try {
    text = readFileSync(file, "utf-8");
  } catch {
    return null;
  }
  const parts = split(text);
  return parts ? summaryOf(file, parts) : null;
};

// This worktree's plans, newest first.
export const plansFor = (project: string, worktree: string): PlanSummary[] => {
  let names: string[];
  try {
    names = readdirSync(plansDir(project)).filter((name) =>
      name.endsWith(".md")
    );
  } catch {
    return [];
  }
  return names
    .map((name) => readPlan(path.join(plansDir(project), name)))
    .filter(
      (plan): plan is PlanSummary => plan !== null && plan.worktree === worktree
    )
    .toSorted((a, b) => b.mtime - a.mtime || b.file.localeCompare(a.file));
};

export const isOpen = (
  plan: Pick<PlanSummary, "status"> | null | undefined
): boolean => plan?.status === "draft" || plan?.status === "approved";

// The active plan: the one the state names, else the newest draft or approved plan here.
export const activePlan = (
  state: { readonly activePlan: string | null },
  project: string,
  worktree: string
): PlanSummary | null => {
  const named = state.activePlan ? readPlan(state.activePlan) : null;
  return named ?? plansFor(project, worktree).find(isOpen) ?? null;
};

// A draft that has waited more than 7 days is not approved by a bare /ad:implement.
// The age comes from the date in the file name, which plan new sets once. The file's
// modified time would make a draft look new again each time a ruling is added to it.
export const isStale = (
  plan: Pick<PlanSummary, "file" | "mtime">,
  now: number = Date.now()
): boolean => {
  const date = path.basename(plan.file).match(DATED_NAME)?.groups?.date;
  const written = date ? Date.parse(`${date}T00:00:00Z`) : plan.mtime;
  return Math.floor((now - written) / DAY_MS) > STALE_DAYS;
};

// The one plan line: load prints it, and `ad.mjs plan status` opens with it.
export const planLine = (plan: PlanSummary | null | undefined): string => {
  if (!plan) {
    return "Plan: none";
  }
  const next = plan.next ? `, next: ${plan.next.id} ${plan.next.title}` : "";
  return `Plan: ${plan.file} (status: ${plan.status}, ${plan.done}/${plan.total} tasks done${next})`;
};

// The lines of a plan that has front matter, with the fields set, joined again.
const withFront = (
  lines: string[],
  fields: Readonly<Record<string, string>>
): string => {
  const find = (name: string): number =>
    lines.findIndex(
      (line, i) =>
        i > 0 && i < lines.indexOf("---", 1) && line.startsWith(`${name}:`)
    );
  for (const [name, value] of Object.entries(fields)) {
    const line = `${name}: ${value}`.trimEnd();
    const at = find(name);
    if (at >= 0) {
      lines[at] = line;
    } else {
      lines.splice(find("status") + 1 || 1, 0, line);
    }
  }
  return lines.join("\n");
};

// The plan text with front matter fields set. A field with no line gets one, after status.
export const setFront = (
  text: string,
  fields: Readonly<Record<string, string>>
): string => {
  const lines = String(text).split("\n");
  const end = lines[0] === "---" ? lines.indexOf("---", 1) : -1;
  return end < 0 ? text : withFront(lines, fields);
};
