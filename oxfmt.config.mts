import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

import { ignores } from "./ultracite.ignores.mts";

export default defineConfig({
  ...ultracite,
  ignorePatterns: [...ultracite.ignorePatterns, ...ignores],
});
