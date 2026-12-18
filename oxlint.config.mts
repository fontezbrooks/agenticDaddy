import { defineConfig } from "oxlint";
import core from "ultracite/oxlint/core";

import { ignores } from "./ultracite.ignores.mts";

export default defineConfig({
  env: core.env,
  extends: [core],
  ignorePatterns: [...core.ignorePatterns, ...ignores],
});
