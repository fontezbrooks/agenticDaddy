// Replaces text that looks like a key, a token or a password. Used for session records,
// notes, the learning digest and every learned skill, and by maskCommand for a command line. The first eight shapes are the ones
// ecc's redactor covers. Phase 5 adds four that have no fixed prefix, so each of those is
// written to leave ordinary prose and code alone: `TOKEN_COUNT=5`, "the password field" and
// the word "bearer" in a sentence come out as they went in.
//
// The patterns with the i flag keep it without u: with u and i, ſ (U+017F) matches s and the
// Kelvin sign (U+212A) matches k, so a pattern would match text it does not match today.
export const MASK = "[masked]";

const TOKENS: readonly RegExp[] = [
  // Anthropic, OpenAI
  /\bsk-[A-Za-z0-9_-]{20,}/gu,
  // GitHub
  /\bgh[pousr]_[A-Za-z0-9]{20,}/gu,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/gu,
  // GitLab
  /\bglpat-[A-Za-z0-9_-]{16,}/gu,
  /\bnpm_[A-Za-z0-9]{20,}/gu,
  // AWS
  /\bA[KS]IA[A-Z0-9]{16}\b/gu,
  // JWT
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/gu,
  // Slack
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/gu,
];

// A private key block, to its END line. A block cut off before its END line (a prompt is cut
// at 2,000 characters) is masked through its last line of key text.
const PRIVATE_KEY =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----|(?:\s+[A-Za-z0-9+/=]{20,}(?=\s|$))*)/gu;

// scheme://user:password@host. The user, which can be empty, and the host stay.
const URL_PASSWORD =
  // oxlint-disable-next-line require-unicode-regexp -- i flag: u would add ſ and K (see the top)
  /\b(?<before>[a-z][a-z0-9+.-]*:\/\/[^\s:@/]*:)[^\s/]+(?=@)/gi;

// "Bearer <token>" as in a header. A token has a digit; a word in a sentence does not.
// oxlint-disable-next-line require-unicode-regexp -- i flag: u would add ſ and K (see the top)
const BEARER = /\b(?<word>Bearer\s+)(?<token>[A-Za-z0-9._~+/=-]{16,})/gi;

// NAME=value or NAME: value, where the name holds SECRET, TOKEN, PASSWORD, PASSWD or API_KEY
// (also written APIKEY or API-KEY, as in the X-API-Key header).
// Groups: the name, the separator, then a quoted value or a bare one.
const ASSIGNMENT =
  // oxlint-disable-next-line require-unicode-regexp -- i flag: u would add ſ and K (see the top)
  /\b(?<name>[A-Za-z0-9_.-]*(?:secret|token|password|passwd|api[_-]?key)[A-Za-z0-9_-]*)(?<separator>["']?\s*[=:]\s*)(?:(?<quote>["'])(?<quoted>[^"'\n]{6,}?)\k<quote>|(?<bare>[^\s"'&;,)]+))/gi;

const MIN_LENGTH = 6;
const NOT_VALUES: ReadonlySet<string> = new Set([
  "undefined",
  "string",
  "number",
  "boolean",
  "required",
  "optional",
  "redacted",
]);
const NUMBER = /^[\d.]+$/u;
// oxlint-disable-next-line require-unicode-regexp -- i flag: u would add ſ and K (see the top)
const PLACE = /^(?:[$<[{/~]|\.\.?\/|https?:\/\/)/i;
const DIGIT = /\d/u;
const ENV_NAME = /^[A-Z0-9_]+$/u;
const COLON = /^["']?:\s+$/u;
// A number, a word that stands for a type or for nothing, a variable, a placeholder, a path
// or a URL, or text that is already masked.
const isPlain = (value: string): boolean =>
  value.length < MIN_LENGTH ||
  NUMBER.test(value) ||
  NOT_VALUES.has(value.toLowerCase()) ||
  PLACE.test(value);
const hasDigit = (value: string): boolean => DIGIT.test(value);

const assignment = (
  match: string,
  name: string,
  separator: string,
  quote: string | undefined,
  quoted: string | undefined,
  bare: string | undefined
): string => {
  if (quote) {
    return isPlain(quoted ?? "")
      ? match
      : `${name}${separator}${quote}${MASK}${quote}`;
  }
  const value = bare ?? "";
  if (isPlain(value)) {
    return match;
  }
  // A bare value is masked only where a secret is likely, because code and prose have the
  // same shape: `token = getToken()`, `password: string`, "a note on tokens: remember".
  //   NAME=value with no spaces: when the name is all capitals, as in a shell or an env file, or the value has a digit.
  //   name: value: when the value has a digit and is at least eight characters.
  const isEnvName = separator === "=" && ENV_NAME.test(name);
  const isLikely =
    separator === "="
      ? isEnvName || hasDigit(value)
      : COLON.test(separator) && hasDigit(value) && value.length >= 8;
  return isLikely ? `${name}${separator}${MASK}` : match;
};

export const mask = (text: unknown): string => {
  let out = String(text ?? "");
  for (const pattern of TOKENS) {
    out = out.replaceAll(pattern, MASK);
  }
  return out
    .replaceAll(PRIVATE_KEY, MASK)
    .replaceAll(URL_PASSWORD, `$1${MASK}`)
    .replaceAll(BEARER, (match: string, word: string, token: string) =>
      hasDigit(token) ? `${word}${MASK}` : match
    )
    .replaceAll(ASSIGNMENT, assignment);
};

// --- a command line ---
// The same masker for a command. `mask` leaves `api_token=word` and `--token word` alone, because
// code and prose look the same. In a command the place says what is a value, so there it is
// masked whatever it looks like. What stays readable: the program, the names and the order.

// One word as the shell reads it, with its quotes. A quote that never closes runs to the end.
const WORD =
  /(?:'[^']*(?:'|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)|\\[\s\S]|[^\s'"\\;|&<>()`])+/gu;
// A word that ends in one quoted piece, as in "…", -H"…" or --header='…'. The closing quote can be missing.
const QUOTED =
  /^(?<lead>[^'"]*)(?:'(?<single>[^']*)(?<singleEnd>'?)|"(?<double>(?:\\[\s\S]|[^"\\])*)(?<doubleEnd>"?))$/u;
const OPTION = /^--?[\w-]+$/u;
const SECRET_NAME =
  // oxlint-disable-next-line require-unicode-regexp -- i flag: u would add ſ and K (see the top)
  /secret|token|passw(?:or)?d|passphrase|credential|(?:api|access|private)[_-]?key|(?:^|[^a-z0-9])(?:pass|pwd|key|auth)$/i;
// `--token-file` and `--password-stdin` say where the secret is, not what it is.
// oxlint-disable-next-line require-unicode-regexp -- i flag: u would add ſ and K (see the top)
const NAMES_A_PLACE = /(?:file|path|dir|stdin)$/i;
const isSecretName = (name: string): boolean =>
  SECRET_NAME.test(name) && !NAMES_A_PLACE.test(name);
// oxlint-disable-next-line require-unicode-regexp -- i flag: u would add ſ and K (see the top)
const SECRET_HEADER = /^\s*(?:(?:proxy-)?authorization|(?:set-)?cookie)$/i;
const HEADER =
  // oxlint-disable-next-line require-unicode-regexp -- i flag: u would add ſ and K (see the top)
  /^(?<name>\s*[\w-]+)(?<colon>\s*:\s*)(?<scheme>(?:(?:Basic|Bearer|Digest|Token)\s+)?)(?<value>\S[\s\S]*)$/i;
const VARIABLE = /^(?<variable>[\w.-]+)=(?<whole>[\s\S]+)$/u;
const RUNS_A_COMMAND = /^-\w*c$/u;
const HEADER_OPTION = /^(?:-H|--header)$/u;
const USER_OPTION = /^(?:-u|--user|--proxy-user)$/u;
// user:password, with the quotes around both or around the password only.
const USER_PASSWORD =
  /^(?:(?<inside>(?<quote>["'])[^:]+:)(?<password>[\s\S]+)\k<quote>|(?<user>[^:"']+:)(?<alone>[\s\S]+))$/u;
// What stands between an option and its value: spaces, or a line that goes on.
const GAP = /^(?:[ \t]|\\\r?\n)+$/u;
// Nothing, a variable, a command whose output is the value, a short number, or a switch.
const NO_SECRET =
  // oxlint-disable-next-line require-unicode-regexp -- i flag: u would add ſ and K (see the top)
  /^(?:|\$\w+|\$\{\w+\}|\$(?:\([\s\S]*)?|\d{1,5}|true|false|null|undefined|\[masked\])$/i;
// Between single quotes a $ is only a character, so '$ecret' is no variable.
const LITERAL = /^'[^']*\$/u;
const IN_QUOTES = /^(?<quote>["'])(?<inner>[\s\S]*)\k<quote>$/u;
const NAMES = /^[^'"]*/u;
const EQUALS_AT_END = /[=]$/u;
const LINE_GOES_ON = /^\\\r?\n$/u;
const hidden = (value: string): string =>
  !LITERAL.test(value) && NO_SECRET.test(value.replace(IN_QUOTES, "$2"))
    ? value
    : MASK;

// The value of -u user:password, with the password masked.
const maskUser = (word: string): string =>
  word.replace(
    USER_PASSWORD,
    (
      _: string,
      inside: string | undefined,
      quote: string | undefined,
      password: string | undefined,
      user: string | undefined,
      alone: string | undefined
    ) =>
      quote
        ? `${inside ?? ""}${hidden(password ?? "")}${quote}`
        : `${user ?? ""}${hidden(alone ?? "")}`
  );

// A header whose name says it holds a secret, with its value masked. Null for any other text.
const maskHeader = (text: string, isHeader: boolean): string | null => {
  const {
    name = "",
    colon = "",
    scheme = "",
    value = "",
  } = text.match(HEADER)?.groups ?? {};
  const isSecret = SECRET_HEADER.test(name) || (isHeader && isSecretName(name));
  return name && isSecret ? `${name}${colon}${scheme}${hidden(value)}` : null;
};

// What one quoted word holds: a header, one NAME=value, or a command of its own. After -c, as in
// `sh -c "API_TOKEN=… npm test"`, the value ends at the space. Anywhere else the space is part of it.
const maskInside = (text: string, option: string): string => {
  const isHeader = HEADER_OPTION.test(option);
  const header = maskHeader(text, isHeader);
  if (header !== null) {
    return header;
  }
  if (isHeader) {
    return text;
  }
  const found = RUNS_A_COMMAND.test(option)
    ? undefined
    : text.match(VARIABLE)?.groups;
  const variable = found?.variable ?? "";
  const whole = found?.whole ?? "";
  return variable && isSecretName(variable) && hidden(whole) !== whole
    ? `${variable}=${MASK}`
    : maskCommand(text);
};

// NAME=value and --name=value. The name ends at the first = that follows the name of a secret.
// Null when the word holds none.
const maskNamed = (word: string): string | null => {
  const names = word.match(NAMES)?.[0] ?? "";
  let start = 0;
  for (let at = names.indexOf("="); at >= 0; at = names.indexOf("=", start)) {
    const value = word.slice(at + 1);
    if (isSecretName(names.slice(start, at)) && hidden(value) !== value) {
      return word.slice(0, at + 1) + MASK;
    }
    start = at + 1;
  }
  return null;
};

// `before` is the option this word is the value of, or ''.
const maskWord = (word: string, before: string): string => {
  if (OPTION.test(before) && isSecretName(before) && !word.startsWith("-")) {
    return hidden(word);
  }
  if (USER_OPTION.test(before)) {
    return maskUser(word);
  }
  const named = maskNamed(word);
  if (named !== null) {
    return named;
  }
  const quoted = word.match(QUOTED)?.groups;
  if (!quoted) {
    return HEADER_OPTION.test(before) ? maskInside(word, before) : word;
  }
  const lead = quoted.lead ?? "";
  const option = lead.replace(EQUALS_AT_END, "") || before;
  if (quoted.single !== undefined) {
    return `${lead}'${maskInside(quoted.single, option)}${quoted.singleEnd ?? ""}`;
  }
  const double = quoted.double ?? "";
  return `${lead}"${maskInside(double.replaceAll('\\"', '"'), option).replaceAll('"', '\\"')}${quoted.doubleEnd ?? ""}`;
};

export const maskCommand = (command: unknown): string => {
  const text = mask(command);
  let before = "";
  let end = 0;
  return text.replaceAll(WORD, (word: string, at: number) => {
    if (LINE_GOES_ON.test(word)) {
      return word;
    }
    const option = GAP.test(text.slice(end, at)) ? before : "";
    before = word;
    end = at + word.length;
    return maskWord(word, option);
  });
};
