// What Ultracite leaves alone in this repository, beside its own list of build
// output and lockfiles. The linter and the formatter both read it.
export const ignores = [
  // Texts the plugin ships (skills, coding rules, prompts, manifests) and the
  // recorded events its tests read. A changed byte here changes the product.
  "plugin/**/*.{md,json,jsonl}",
  ".claude-plugin/marketplace.json",

  // Recorded plans. Their format is one field per line (plugin/hooks/lib/plans.ts
  // reads it so), and the formatter would join the fields into one paragraph.
  "docs/plans/*.md",

  // Vendored: Ultracite's own skill. skills-lock.json holds its hash.
  ".agents/skills/ultracite",
  ".claude/skills/ultracite",
];
