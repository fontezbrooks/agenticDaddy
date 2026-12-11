// Replaces text that looks like a key or token. Used for records now and the learning
// digest in phase 5. The shapes are the ones ecc's redactor covers.
const PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{20,}/g, // Anthropic, OpenAI
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g, // GitHub
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bglpat-[A-Za-z0-9_-]{16,}/g, // GitLab
  /\bnpm_[A-Za-z0-9]{20,}/g,
  /\bA[KS]IA[A-Z0-9]{16}\b/g, // AWS
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWT
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack
];

export const MASK = '[masked]';

export function mask(text) {
  return PATTERNS.reduce((out, pattern) => out.replace(pattern, MASK), String(text ?? ''));
}
