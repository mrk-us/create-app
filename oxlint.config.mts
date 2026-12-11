import { defineConfig } from "oxlint";
import core from "ultracite/oxlint/core";

export default defineConfig({
  env: core.env,
  extends: [core],
  ignorePatterns: core.ignorePatterns,
  jsPlugins: ["@mrk-us/oxlint-plugin", "eslint-plugin-regexp"],
  options: {
    reportUnusedDisableDirectives: "error",
  },
  overrides: [
    {
      files: ["**/*.test.ts"],
      rules: {
        // A fake provider command line has one branch per command.
        complexity: "off",
        "repo/no-em-dash-copy": "off",
      },
    },
  ],
  rules: {
    // Setup steps run one after another on purpose: each step waits for the
    // one before it.
    "no-await-in-loop": "off",
    "regexp/no-super-linear-backtracking": "error",
    "repo/no-chained-type-assertions": "error",
    "repo/no-dev-env-branch": "error",
    "repo/no-em-dash-copy": "error",
    "repo/no-low-value-comments": "error",
    "repo/no-mock-own-module": "error",
    "repo/no-object-parameters": "error",
    "repo/no-polling-loop-in-tests": "error",
    "repo/no-process-env-passthrough": "error",
    "repo/no-real-time-wait-in-tests": "error",
    "repo/no-test-code-in-prod": "error",
    "repo/no-test-in-loop": "error",
    "repo/no-test-timeout-or-unreasoned-skip": "error",
    // The error text is this command line's interface, so tests assert it.
    "repo/no-to-throw-message": "off",
    "repo/no-unknown-returns": "error",
    "repo/no-unknown-type-aliases": "error",
    "repo/no-unsafe-dictionary-type": "error",
    "repo/no-wall-clock-in-tests": "error",
    "repo/no-widen-then-assert": "error",
    "repo/require-suppression-reason": "error",
  },
});
