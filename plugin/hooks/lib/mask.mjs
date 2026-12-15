// Replaces text that looks like a key, a token or a password. Used for session records,
// notes, the learning digest and every learned skill. The first eight shapes are the ones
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

// scheme://user:password@host. The user and the host stay.
const URL_PASSWORD = /\b([a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:)[^\s@/]+(?=@)/gi;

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
