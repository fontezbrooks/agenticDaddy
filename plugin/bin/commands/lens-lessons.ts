// The lessons file of a lens (RSI design 5.7): ~/.claude/agenticdaddy/panel/<lens>/lessons.md. Its
// first line is `version: <n>`, and each lesson is one line that starts with "- ". At most six
// lessons in at most 1,200 characters, each at most 300. No file is the baseline: version 0, the
// roster row alone. A lesson lives here, beside the skill, and never in the text the plugin ships.
export const LIMITS = { lessons: 6, chars: 1200, lesson: 300 } as const;

const VERSION = /^version: (?<n>0|[1-9]\d{0,5})$/u;
const LESSON = /^- (?<text>\S.*)$/u;

export interface Lessons {
  readonly version: number;
  readonly lessons: readonly string[];
}

export const BASELINE: Lessons = { version: 0, lessons: [] };

// Why a set of lessons breaks the limits, or "".
export const limitProblem = (lessons: readonly string[]): string => {
  if (lessons.length > LIMITS.lessons) {
    return `${lessons.length} lessons, over the limit of ${LIMITS.lessons}`;
  }
  if (lessons.some((l) => l.length > LIMITS.lesson)) {
    return `a lesson is over ${LIMITS.lesson} characters`;
  }
  const chars = lessons.reduce((n, l) => n + l.length, 0);
  return chars > LIMITS.chars
    ? `the lessons hold ${chars} characters, over the limit of ${LIMITS.chars}`
    : "";
};

// The lessons in a text, or why the text is not a lessons file. null: no file, the baseline.
// Version 0 is the baseline and holds no lessons.
export const parseLessons = (text: string | null): Lessons | string => {
  if (text === null) {
    return BASELINE;
  }
  const [first = "", ...rest] = text.split("\n");
  const version = VERSION.exec(first)?.groups?.n;
  if (version === undefined) {
    return "the first line is not version: <n>";
  }
  if (!text.endsWith("\n")) {
    return "the text does not end with a line break";
  }
  const lines = rest.slice(0, -1);
  const lessons = lines.map((line) => LESSON.exec(line)?.groups?.text?.trim());
  if (lessons.some((l) => l === undefined || l === "")) {
    return 'a line after the version is not one lesson that starts with "- "';
  }
  const kept = lessons.map(String);
  if (version === "0" && kept.length > 0) {
    return "version 0 is the baseline and holds no lessons";
  }
  const problem = limitProblem(kept);
  return problem || { version: Number(version), lessons: kept };
};

export const lessonsText = (l: Lessons): string =>
  `version: ${l.version}\n${l.lessons.map((lesson) => `- ${lesson}\n`).join("")}`;
