import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import {
  TEST_FILE_PATTERN,
  getPropertyName,
  isStringLiteral,
  unwrapExpression,
} from "../utils.ts";

// Opt-in suites that drive real outside services; minutes are the expected cost
// there, not a hidden wait.
const LIVE_TEST_FILE_PATTERN = /\.live\.(?:test|spec)\.[cm]?[jt]sx?$/u;
const TEST_FUNCTIONS = new Set(["describe", "it", "suite", "test"]);
const HOOK_FUNCTIONS = new Set([
  "afterAll",
  "afterEach",
  "beforeAll",
  "beforeEach",
]);
const FOCUS_OR_SKIP_MODIFIERS = new Set(["only", "skip", "todo"]);
const FOCUS_OR_SKIP_FUNCTIONS = new Set([
  "fdescribe",
  "fit",
  "xdescribe",
  "xit",
  "xtest",
]);
const TIMEOUT_OPTIONS = new Set(["retry", "timeout"]);
const SET_CONFIG_OPTIONS = new Set(["hookTimeout", "retry", "testTimeout"]);
const QUARANTINE_PATTERN =
  /quarantine:\s*#\d+|https:\/\/github\.com\/[^\s/]+\/[^\s/]+\/issues\/\d+/u;

const TIMEOUT_MESSAGE =
  "Per-test timeouts and retries hide waits that should be event-driven; the project timeout is the ceiling. Remove the override and await the milestone.";
const SKIP_MESSAGE =
  "A skipped test needs a tracking issue in the comment above it: `// quarantine: #1234 <why>`.";

// Walks `it.skipIf(x).each(cases)` down to the identifier that registers the test.
const chainRoot = (node: unknown): string | null => {
  const expression = unwrapExpression(node);
  if (expression?.type === "Identifier") {
    return expression.name;
  }
  if (expression?.type === "MemberExpression") {
    return chainRoot(expression.object);
  }
  return expression?.type === "CallExpression"
    ? chainRoot(expression.callee)
    : null;
};

const isTestChain = (node: unknown) =>
  TEST_FUNCTIONS.has(chainRoot(node) ?? "");

const optionValues = (node: unknown, names: ReadonlySet<string>) => {
  const expression = unwrapExpression(node);
  return expression?.type === "ObjectExpression"
    ? expression.properties.flatMap((property) =>
        property.type === "Property" &&
        names.has(getPropertyName(property.key) ?? "")
          ? [unwrapExpression(property.value)]
          : []
      )
    : [];
};

const hasOption = (node: unknown, names: ReadonlySet<string>) =>
  optionValues(node, names).length > 0;

const hasEnabledOption = (node: unknown, names: ReadonlySet<string>) =>
  optionValues(node, names).some(
    (value) => value?.type === "Literal" && value.value === true
  );

const isNumericLiteral = (node: unknown) => {
  const expression = unwrapExpression(node);
  return expression?.type === "Literal" && typeof expression.value === "number";
};

const enclosingStatement = (node: ESTree.Node): ESTree.Node => {
  let current: ESTree.Node = node;
  while (current.parent && !/(?:Statement|Declaration)$/u.test(current.type)) {
    current = current.parent;
  }
  return current;
};

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow per-test timeouts and retries, and require a tracking issue for skipped or focused tests.",
    },
  },
  create(context) {
    if (!TEST_FILE_PATTERN.test(context.filename)) {
      return {};
    }
    const checkTimeouts = !LIVE_TEST_FILE_PATTERN.test(context.filename);

    const reportUnlessQuarantined = (node: ESTree.Node) => {
      const comments = context.sourceCode.getCommentsBefore(
        enclosingStatement(node)
      );
      if (comments.some((comment) => QUARANTINE_PATTERN.test(comment.value))) {
        return;
      }
      context.report({ node, message: SKIP_MESSAGE });
    };

    return {
      CallExpression(node) {
        const callee = unwrapExpression(node.callee);
        if (
          callee?.type === "MemberExpression" &&
          chainRoot(callee.object) === "vi" &&
          getPropertyName(callee.property) === "setConfig"
        ) {
          if (
            checkTimeouts &&
            hasOption(node.arguments[0], SET_CONFIG_OPTIONS)
          ) {
            context.report({ node, message: TIMEOUT_MESSAGE });
          }
          return;
        }

        if (callee?.type === "Identifier" && HOOK_FUNCTIONS.has(callee.name)) {
          if (checkTimeouts && isNumericLiteral(node.arguments[1])) {
            context.report({ node, message: TIMEOUT_MESSAGE });
          }
          return;
        }

        if (!isTestChain(callee)) {
          return;
        }
        const [, second, third] = node.arguments;
        // `test(name, { timeout }, fn)` is the options-first spelling of the same override.
        if (
          checkTimeouts &&
          (isNumericLiteral(third) ||
            hasOption(third, TIMEOUT_OPTIONS) ||
            hasOption(second, TIMEOUT_OPTIONS))
        ) {
          context.report({ node, message: TIMEOUT_MESSAGE });
        }
        // `test(name, { skip: true }, fn)` is the options spelling of `test.skip`. A computed value
        // such as `{ skip: windowsHost }` is a platform gate, the same as `skipIf`, and stays allowed.
        if (
          hasEnabledOption(second, FOCUS_OR_SKIP_MODIFIERS) ||
          hasEnabledOption(third, FOCUS_OR_SKIP_MODIFIERS)
        ) {
          reportUnlessQuarantined(node);
        }
      },
      Identifier(node) {
        if (!FOCUS_OR_SKIP_FUNCTIONS.has(node.name)) {
          return;
        }
        const { parent } = node;
        if (parent?.type !== "CallExpression" || parent.callee !== node) {
          return;
        }
        reportUnlessQuarantined(node);
      },
      MemberExpression(node) {
        if (
          !FOCUS_OR_SKIP_MODIFIERS.has(getPropertyName(node.property) ?? "")
        ) {
          return;
        }
        // `it["skip"](...)` is the same registration; only a dynamic key is unknowable here.
        if (node.computed && !isStringLiteral(node.property)) {
          return;
        }
        if (!isTestChain(node.object)) {
          return;
        }
        reportUnlessQuarantined(node);
      },
    };
  },
});
