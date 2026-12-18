// What Ultracite leaves alone in this repository, beside its own list of build
// output and lockfiles. The linter and the formatter both read it. The patterns
// go by extension, so a file that is ported to .ts is checked from then on,
// with no edit here.
export const ignores = [
  // The old JavaScript. It stays as it is until it is ported to TypeScript.
  "**/*.{js,mjs,cjs,jsx}",

  // Texts the plugin ships (skills, coding rules, prompts, manifests) and the
  // recorded events its tests read. A changed byte here changes the product.
  "plugin/**/*.{md,json,jsonl}",
  ".claude-plugin/marketplace.json",

  // Recorded plans. Their format is one field per line (plugin/hooks/lib/plans.mjs
  // reads it so), and the formatter would join the fields into one paragraph.
  "docs/plans/*.md",

  // Vendored: Ultracite's own skill. skills-lock.json holds its hash.
  ".agents/skills/ultracite",
  ".claude/skills/ultracite",
];
