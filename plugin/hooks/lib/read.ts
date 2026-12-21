// Readers for data from outside (hook input, JSON files, transcript lines, git output). They
// never throw and never cast: each returns what is there, or undefined.

export type UnknownRecord = Readonly<Record<string, unknown>>;

export const isRecord = (value: unknown): value is UnknownRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// The value at a path of object keys, or undefined when any step is missing.
export const at = (value: unknown, ...path: readonly string[]): unknown => {
  let current = value;
  for (const key of path) {
    if (!isRecord(current) || !Object.hasOwn(current, key)) {
      return undefined;
    }
    current = current[key];
  }
  return current;
};

export const textAt = (
  value: unknown,
  ...path: readonly string[]
): string | undefined => {
  const found = at(value, ...path);
  return typeof found === "string" ? found : undefined;
};
