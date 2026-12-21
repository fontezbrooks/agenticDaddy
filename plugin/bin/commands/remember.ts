// ad.mjs remember "<text>" [--global] (plugin spec 8.3): keep one note the person asked to
// keep. The note goes to memory under ad/notes/<slug>. The slug comes from the note's first
// words, because load prints memory names and not bodies. It needs no session.
import { mask } from "../../hooks/lib/mask.ts";
import { memory } from "../../memory/index.ts";
import { context, refuse, stdin, UsageError, EXIT } from "./context.ts";

const MAX_LENGTH = 4000;
const SLUG_WORDS = 6;
const SLUG_LENGTH = 48;
// A key that is taken by another note gets -2, then -3. Past this, something is wrong.
const MAX_SUFFIX = 99;
const USAGE =
  'Usage: ad.mjs remember [--global] "<text>", or the text on standard input';

const today = (): string => new Date().toISOString().slice(0, 10);

// The first words of the text, in lower case, with every run of other characters as one dash.
const slug = (text: string): string => {
  const words = text
    .split(/\s+/u)
    .filter(Boolean)
    .slice(0, SLUG_WORDS)
    .join(" ")
    .toLowerCase();
  const cut = words
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replace(/^-+/u, "")
    .slice(0, SLUG_LENGTH)
    .replace(/-+$/u, "");
  return cut || `note-${today()}`;
};

// The note's own text, without the line this command adds under it.
const noteText = (saved: string): string =>
  saved.replace(/\n\nRemembered [^\n]*\n?$/u, "");

const remember = async (_name: string, args: string[]): Promise<number> => {
  const ctx = context(args, { global: { type: "boolean" } });
  // Masked first: the key, the file and the output are all made from the masked text.
  const text = mask(ctx.positionals.join(" ").trim() || stdin().trim());
  if (text === "") {
    throw new UsageError(USAGE);
  }
  if (text.length > MAX_LENGTH) {
    return refuse(
      `The note is ${text.length} characters. The limit is 4,000. Nothing was stored.`
    );
  }

  const scope = ctx.values.global ? "global" : "project";
  const store = await memory({ cwd: process.cwd() });
  const base = `ad/notes/${slug(text)}`;
  for (let n = 1; n <= MAX_SUFFIX; n += 1) {
    const key = n === 1 ? base : `${base}-${n}`;
    // oxlint-disable-next-line no-await-in-loop -- one key at a time: the first free one is taken
    const saved = await store.load({ scope, key });
    if (saved !== null && noteText(saved) === text) {
      console.log(
        `This note is already kept: ${key} (${scope}, ${store.name}). Nothing was written.`
      );
      return EXIT.ok;
    }
    if (saved !== null) {
      continue;
    }
    // oxlint-disable-next-line no-await-in-loop -- the loop ends after this write
    await store.save({
      scope,
      key,
      text: `${text}\n\nRemembered ${today()}, project ${ctx.project}, branch ${ctx.git?.branch || "none"}.\n`,
    });
    console.log(`Remembered: ${key} (${scope}, ${store.name})`);
    return EXIT.ok;
  }
  return refuse(
    `${MAX_SUFFIX} notes already start with these words. Nothing was stored.`
  );
};

export default remember;
