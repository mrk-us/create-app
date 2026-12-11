import { defineConfig } from "oxlint";

// Ultracite's Biome preset lints and formats this repo. Oxlint runs only the
// rules Biome does not have.
export default defineConfig({
  categories: { correctness: "off" },
  ignorePatterns: ["dist"],
  jsPlugins: ["./oxlint-plugin/index.ts", "eslint-plugin-regexp"],
  options: {
    reportUnusedDisableDirectives: "error",
  },
  overrides: [
    {
      files: ["**/*.test.ts"],
      rules: { "repo/no-em-dash-copy": "off" },
    },
  ],
  rules: {
    "regexp/no-super-linear-backtracking": "error",
    "repo/no-em-dash-copy": "error",
    "repo/no-low-value-comments": "error",
    "repo/no-mock-own-module": "error",
    "repo/no-polling-loop-in-tests": "error",
    "repo/no-process-env-passthrough": "error",
    "repo/no-real-time-wait-in-tests": "error",
    "repo/no-test-in-loop": "error",
    "repo/no-test-timeout-or-unreasoned-skip": "error",
    // The error text is this command line's interface, so tests assert it.
    "repo/no-to-throw-message": "off",
    "repo/no-wall-clock-in-tests": "error",
    "repo/no-chained-type-assertions": "error",
    "repo/no-dev-env-branch": "error",
    "repo/no-object-parameters": "error",
    "repo/no-test-code-in-prod": "error",
    "repo/no-unknown-returns": "error",
    "repo/no-unknown-type-aliases": "error",
    "repo/no-unsafe-dictionary-type": "error",
    "repo/no-widen-then-assert": "error",
    "repo/require-suppression-reason": "error",
  },
});
