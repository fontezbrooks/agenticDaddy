// enhance (UserPromptSubmit, PostToolUse, Stop, SessionStart): put the prompt enhancer's
// instructions beside what a person types. The session itself then asks what is missing, writes
// the enhanced prompt and goes on with the work. A hook can't replace a prompt (hooks reference),
// and a second model would not know the conversation and would be paid for on every prompt.
// The whole text goes in once a session, and one line with each later prompt. Claude Code keeps
// it in the conversation until a compaction, so at SessionStart this rule only notes that one
// happened.
// Stop: a person sees the last message of a turn whole, but text before a tool call comes back
// as a hidden thinking block (Claude's prompting guides, "User-facing progress updates"). So the
// enhanced prompt is a message of its own that ends the turn, and this rule carries the turn on.
// PostToolUse: when a question is answered, one line. Without it Claude starts on the work and
// the enhanced prompt is never shown. The tool has run by then, so `block` stops nothing: it puts
// the line beside the answers. As added context it was passed over (plan 2026-12-15-prompt-enhancer.md).
import { readFileSync } from "node:fs";
import path from "node:path";

import { isObserve } from "../lib/flags.ts";
import type { Env } from "../lib/flags.ts";
import { typedByPerson, NOT_TYPED } from "../lib/prompt.ts";
import { at } from "../lib/read.ts";
import { read, update, sessionKind, observe } from "../lib/state.ts";
import type { SessionState } from "../lib/state.ts";
import type {
  ContextOutput,
  HookEvent,
  HookInput,
  RuleRun,
} from "../lib/types.ts";

// The flags of the state this rule sets.
type EnhancerFields = Partial<
  Pick<SessionState, "isEnhancerSent" | "isEnhancing" | "isCarriedOn">
>;

const ENHANCER = path.join(
  import.meta.dirname,
  "..",
  "..",
  "enhancer",
  "claude.md"
);
const REMINDER =
  "The agenticDaddy prompt enhancer is still on: a vague or incomplete request is enhanced first, as described earlier in this session. Everything else gets the normal reply.";
// The terminal shows both lines to the person too, this one under "hook reported a problem" and
// the other after "Stop hook says:".
const ANSWERED =
  'No problem, only the next step: the next message is the enhanced prompt and nothing else, with no tool call, ending with "Starting on it now." Nothing is edited or run before it. (A question in the middle of work already under way needs none.)';
const CARRY_ON =
  "The enhanced prompt is shown. The work it describes starts now, no approval needed.";
// How a message that ends with the enhanced prompt looks (enhancer/claude.md).
const ENDS_ENHANCED = /\bEnhanced prompt\b[\s\S]*\bStarting on it now\W*$/u;
const SLASH_COMMAND = /^\/[\w:.-]+(?:\s|$)/u;
const WORD_BREAK = /[\s.,!]+/u;
const NUMBER_OR_LETTER = /^(?:\d+|[a-e])$/u;
const CREDIT = /^<!--[\s\S]*?-->/u;
// A prompt of a few of these words, or a number or a letter, only answers. Claude would leave it
// as it is, so nothing is added.
const ANSWER_WORDS = new Set(
  (
    "y yes yep yeah n no nope ok okay sure fine good great perfect please thanks thank you go on ahead continue proceed resume next " +
    "do it that this and correct right agreed approved lgtm stop wait option"
  ).split(" ")
);
const MOST_ANSWER_WORDS = 5;

const isAnswer = (text: string): boolean => {
  const words = text.toLowerCase().split(WORD_BREAK).filter(Boolean);
  return (
    words.length <= MOST_ANSWER_WORDS &&
    words.every((word) => ANSWER_WORDS.has(word) || NUMBER_OR_LETTER.test(word))
  );
};

// The file without the comment that holds the credit.
const instructions = (): string =>
  readFileSync(ENHANCER, "utf-8").replace(CREDIT, "").trim();

const context = (
  event: HookEvent,
  additionalContext: string
): ContextOutput => ({
  hookSpecificOutput: { hookEventName: event, additionalContext },
});

// What goes beside this prompt, or null when it stays as it is.
const besidePrompt = (
  input: HookInput,
  state: SessionState,
  env: Env
): string | null => {
  // A brainstorm asks its own questions, and "starting on it now" is what it must not do.
  if (sessionKind(state, env) !== "attended" || state.isBrainstorming) {
    return null;
  }
  const text = typedByPerson(at(input, "prompt"));
  if (text === "" || SLASH_COMMAND.test(text) || isAnswer(text)) {
    return null;
  }
  return state.isEnhancerSent ? REMINDER : instructions();
};

const enhance: RuleRun = (input, { event, env }) => {
  const session = at(input, "session_id");
  // throws on a bad session id, and the dispatcher prints nothing
  const state = read(session);
  const change = (fields: EnhancerFields): void => {
    if (
      Object.entries(fields).some(([key, value]) => at(state, key) !== value)
    ) {
      update(session, (s) => ({ ...s, ...fields }));
    }
  };
  if (event === "SessionStart") {
    // Settings change when a session starts again: what it was enhancing under the old ones is over.
    change(
      at(input, "source") === "compact"
        ? { isEnhancerSent: false }
        : { isEnhancing: false }
    );
    return null;
  }
  if (event !== "UserPromptSubmit" && isObserve(env)) {
    return null;
  }
  if (event === "PostToolUse") {
    return state.isEnhancing ? { decision: "block", reason: ANSWERED } : null;
  }
  if (event === "Stop") {
    if (
      !state.isEnhancing ||
      !ENDS_ENHANCED.test(String(at(input, "last_assistant_message") ?? ""))
    ) {
      return null;
    }
    change({ isEnhancing: false, isCarriedOn: true });
    return context(event, CARRY_ON);
  }
  // it can arrive in the middle of a turn
  if (NOT_TYPED.has(at(input, "source"))) {
    return null;
  }
  const text = besidePrompt(input, state, env);
  if (text !== null && isObserve(env)) {
    observe({ session, rule: "enhance", would: "add the enhancer" });
    return null;
  }
  change({
    isEnhancing: text !== null,
    isEnhancerSent: state.isEnhancerSent || text !== null,
  });
  return text === null ? null : context(event, text);
};

export default enhance;
