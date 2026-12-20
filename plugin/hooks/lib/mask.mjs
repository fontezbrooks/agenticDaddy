// Replaces text that looks like a key, a token or a password. Used for session records,
// notes, the learning digest and every learned skill, and by maskCommand for a command line. The first eight shapes are the ones
// ecc's redactor covers. Phase 5 adds four that have no fixed prefix, so each of those is
// written to leave ordinary prose and code alone: `TOKEN_COUNT=5`, "the password field" and
// the word "bearer" in a sentence come out as they went in.
export const MASK = '[masked]';

const TOKENS = [
  /\bsk-[A-Za-z0-9_-]{20,}/g, // Anthropic, OpenAI
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g, // GitHub
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bglpat-[A-Za-z0-9_-]{16,}/g, // GitLab
  /\bnpm_[A-Za-z0-9]{20,}/g,
  /\bA[KS]IA[A-Z0-9]{16}\b/g, // AWS
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWT
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack
];

// A private key block, to its END line. A block cut off before its END line (a prompt is cut
// at 2,000 characters) is masked through its last line of key text.
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----|(?:\s+[A-Za-z0-9+/=]{20,}(?=\s|$))*)/g;

// scheme://user:password@host. The user, which can be empty, and the host stay.
const URL_PASSWORD = /\b([a-z][a-z0-9+.-]*:\/\/[^\s:@/]*:)[^\s/]+(?=@)/gi;

// "Bearer <token>" as in a header. A token has a digit; a word in a sentence does not.
const BEARER = /\b(Bearer\s+)([A-Za-z0-9._~+/=-]{16,})/gi;

// NAME=value or NAME: value, where the name holds SECRET, TOKEN, PASSWORD, PASSWD or API_KEY
// (also written APIKEY or API-KEY, as in the X-API-Key header).
// Groups: the name, the separator, then a quoted value or a bare one.
const ASSIGNMENT = /\b([A-Za-z0-9_.-]*(?:secret|token|password|passwd|api[_-]?key)[A-Za-z0-9_-]*)(["']?\s*[=:]\s*)(?:(["'])([^"'\n]{6,}?)\3|([^\s"'&;,)]+))/gi;

const MIN_LENGTH = 6;
const NOT_VALUES = new Set(['undefined', 'string', 'number', 'boolean', 'required', 'optional', 'redacted']);
// A number, a word that stands for a type or for nothing, a variable, a placeholder, a path
// or a URL, or text that is already masked.
const isPlain = (value) => value.length < MIN_LENGTH || /^[\d.]+$/.test(value) || NOT_VALUES.has(value.toLowerCase()) || /^(?:[$<[{/~]|\.\.?\/|https?:\/\/)/i.test(value);
const hasDigit = (value) => /\d/.test(value);

function assignment(match, name, separator, quote, quoted, bare) {
  if (quote) return isPlain(quoted) ? match : `${name}${separator}${quote}${MASK}${quote}`;
  if (isPlain(bare)) return match;
  // A bare value is masked only where a secret is likely, because code and prose have the
  // same shape: `token = getToken()`, `password: string`, "a note on tokens: remember".
  //   NAME=value with no spaces: when the name is all capitals, as in a shell or an env file, or the value has a digit.
  //   name: value: when the value has a digit and is at least eight characters.
  const isEnvName = separator === '=' && /^[A-Z0-9_]+$/.test(name);
  const isLikely = separator === '=' ? isEnvName || hasDigit(bare) : /^["']?:\s+$/.test(separator) && hasDigit(bare) && bare.length >= 8;
  return isLikely ? `${name}${separator}${MASK}` : match;
}

export function mask(text) {
  return TOKENS.reduce((out, pattern) => out.replace(pattern, MASK), String(text ?? ''))
    .replace(PRIVATE_KEY, MASK)
    .replace(URL_PASSWORD, `$1${MASK}`)
    .replace(BEARER, (match, word, token) => (hasDigit(token) ? `${word}${MASK}` : match))
    .replace(ASSIGNMENT, assignment);
}

// --- a command line ---
// The same masker for a command. `mask` leaves `api_token=word` and `--token word` alone, because
// code and prose look the same. In a command the place says what is a value, so there it is
// masked whatever it looks like. What stays readable: the program, the names and the order.

// One word as the shell reads it, with its quotes. A quote that never closes runs to the end.
const WORD = /(?:'[^']*(?:'|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)|\\[\s\S]|[^\s'"\\;|&<>()`])+/g;
// A word that ends in one quoted piece, as in "…", -H"…" or --header='…'. The closing quote can be missing.
const QUOTED = /^([^'"]*)(?:'([^']*)('?)|"((?:\\[\s\S]|[^"\\])*)("?))$/;
const OPTION = /^--?[\w-]+$/;
const SECRET_NAME = /secret|token|passw(?:or)?d|passphrase|credential|(?:api|access|private)[_-]?key|(?:^|[^a-z0-9])(?:pass|pwd|key|auth)$/i;
// `--token-file` and `--password-stdin` say where the secret is, not what it is.
const NAMES_A_PLACE = /(?:file|path|dir|stdin)$/i;
const isSecretName = (name) => SECRET_NAME.test(name) && !NAMES_A_PLACE.test(name);
const SECRET_HEADER = /^\s*(?:(?:proxy-)?authorization|(?:set-)?cookie)$/i;
const HEADER = /^(\s*[\w-]+)(\s*:\s*)((?:(?:Basic|Bearer|Digest|Token)\s+)?)(\S[\s\S]*)$/i;
const VARIABLE = /^([\w.-]+)=([\s\S]+)$/;
const RUNS_A_COMMAND = /^-\w*c$/;
const HEADER_OPTION = /^(?:-H|--header)$/;
const USER_OPTION = /^(?:-u|--user|--proxy-user)$/;
// user:password, with the quotes around both or around the password only.
const USER_PASSWORD = /^(?:((["'])[^:]+:)([\s\S]+)\2|([^:"']+:)([\s\S]+))$/;
// What stands between an option and its value: spaces, or a line that goes on.
const GAP = /^(?:[ \t]|\\\r?\n)+$/;
// Nothing, a variable, a command whose output is the value, a short number, or a switch.
const NO_SECRET = /^(?:|\$\w+|\$\{\w+\}|\$(?:\([\s\S]*)?|\d{1,5}|true|false|null|undefined|\[masked\])$/i;
// Between single quotes a $ is only a character, so '$ecret' is no variable.
const LITERAL = /^'[^']*\$/;
const hidden = (value) => (!LITERAL.test(value) && NO_SECRET.test(value.replace(/^(["'])([\s\S]*)\1$/, '$2')) ? value : MASK);

// `before` is the option this word is the value of, or ''.
function maskWord(word, before) {
  if (OPTION.test(before) && isSecretName(before) && !word.startsWith('-')) return hidden(word);
  if (USER_OPTION.test(before)) return word.replace(USER_PASSWORD, (_, inside, quote, password, user, alone) => (quote ? inside + hidden(password) + quote : user + hidden(alone)));
  // NAME=value and --name=value. The name ends at the first = that follows the name of a secret.
  const names = word.match(/^[^'"]*/)[0];
  for (let start = 0, at = names.indexOf('='); at >= 0; start = at + 1, at = names.indexOf('=', start)) {
    const value = word.slice(at + 1);
    if (isSecretName(names.slice(start, at)) && hidden(value) !== value) return word.slice(0, at + 1) + MASK;
  }
  const quoted = word.match(QUOTED);
  if (!quoted) return HEADER_OPTION.test(before) ? maskInside(word, before) : word;
  const [, lead, single, singleEnd, double, doubleEnd] = quoted;
  const option = lead.replace(/=$/, '') || before;
  if (single !== undefined) return `${lead}'${maskInside(single, option)}${singleEnd}`;
  return `${lead}"${maskInside(double.replaceAll('\\"', '"'), option).replaceAll('"', '\\"')}${doubleEnd}`;
}

// What one quoted word holds: a header, one NAME=value, or a command of its own. After -c, as in
// `sh -c "API_TOKEN=… npm test"`, the value ends at the space. Anywhere else the space is part of it.
function maskInside(text, option) {
  const isHeader = HEADER_OPTION.test(option);
  const [, name, colon, scheme, value] = text.match(HEADER) ?? [];
  if (name && (SECRET_HEADER.test(name) || (isHeader && isSecretName(name)))) return name + colon + scheme + hidden(value);
  if (isHeader) return text;
  const [, variable, whole] = (!RUNS_A_COMMAND.test(option) && text.match(VARIABLE)) || [];
  return variable && isSecretName(variable) && hidden(whole) !== whole ? `${variable}=${MASK}` : maskCommand(text);
}

export function maskCommand(command) {
  const text = mask(command);
  let before = '';
  let end = 0;
  return text.replace(WORD, (word, at) => {
    if (/^\\\r?\n$/.test(word)) return word;
    const option = GAP.test(text.slice(end, at)) ? before : '';
    before = word;
    end = at + word.length;
    return maskWord(word, option);
  });
}
