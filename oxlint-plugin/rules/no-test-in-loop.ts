import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import {
  TEST_FILE_PATTERN,
  getPropertyName,
  unwrapExpression,
} from "../utils.ts";

// node:test has no `.each`, so files written against it keep their loops.
const NODE_TEST_IMPORT_PATTERN = /["']node:test["']/u;
const TEST_FUNCTIONS = new Set(["describe", "it", "suite", "test"]);
const LOOPS = new Set(["ForStatement", "ForInStatement", "ForOfStatement"]);
const FUNCTIONS = new Set([
  "ArrowFunctionExpression",
  "FunctionExpression",
  "FunctionDeclaration",
]);

// The test function behind `it(...)` or `it.each(cases)`.
const testFunctionName = (callee: unknown): string | null => {
  const expression = unwrapExpression(callee);
  if (expression?.type === "Identifier") {
    return TEST_FUNCTIONS.has(expression.name) ? expression.name : null;
  }
  return expression?.type === "MemberExpression" &&
    getPropertyName(expression.property) === "each"
    ? testFunctionName(expression.object)
    : null;
};

const isInsideLoop = (node: ESTree.Node): boolean => {
  let current = node.parent;
  while (current) {
    if (LOOPS.has(current.type)) {
      return true;
    }
    if (FUNCTIONS.has(current.type)) {
      return false;
    }
    current = current.parent;
  }
  return false;
};

export default defineRule({
  create(context) {
    if (
      !TEST_FILE_PATTERN.test(context.filename) ||
      NODE_TEST_IMPORT_PATTERN.test(context.sourceCode.text)
    ) {
      return {};
    }
    return {
      CallExpression(node) {
        const name = testFunctionName(node.callee);
        if (name === null || !isInsideLoop(node)) {
          return;
        }
        context.report({
          message: `Do not declare ${name}(…) inside a for loop. Use ${name}.each(cases)(name, …) instead.`,
          node: node.callee,
        });
      },
    };
  },
  meta: {
    docs: {
      description:
        "Disallow declaring tests inside a for loop; use it.each or describe.each instead.",
    },
    type: "suggestion",
  },
});
