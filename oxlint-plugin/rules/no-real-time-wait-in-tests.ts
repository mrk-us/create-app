import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import {
  TEST_FILE_PATTERN,
  getPropertyName,
  isIdentifier,
  memberNames,
  unwrapExpression,
} from "../utils.ts";

const TIMER_PROMISES_MODULES = new Set([
  "node:timers/promises",
  "timers/promises",
]);
const TIMER_FUNCTIONS = new Set(["setTimeout", "setInterval", "setImmediate"]);
const FUNCTIONS = new Set([
  "ArrowFunctionExpression",
  "FunctionExpression",
  "FunctionDeclaration",
]);

const MESSAGE =
  "Real-clock wait in a test. Await the promise or event that marks the milestone, or advance fake timers.";

const isPromiseExecutor = (fn: ESTree.Node) => {
  const { parent } = fn;
  return (
    parent?.type === "NewExpression" &&
    parent.arguments[0] === fn &&
    isIdentifier(parent.callee, "Promise")
  );
};

const isInsidePromiseExecutor = (node: ESTree.Node): boolean => {
  let current = node.parent;
  while (current) {
    if (FUNCTIONS.has(current.type)) {
      return isPromiseExecutor(current);
    }
    current = current.parent;
  }
  return false;
};

const isCallbackTimer = (callee: unknown) => {
  const expression = unwrapExpression(callee);
  return (
    expression?.type === "Identifier" && TIMER_FUNCTIONS.has(expression.name)
  );
};

export default defineRule({
  create(context) {
    if (!TEST_FILE_PATTERN.test(context.filename)) {
      return {};
    }
    const timerPromiseLocals = new Set<string>();
    const timerPromiseNamespaces = new Set<string>();

    const isSleep = (callee: unknown) => {
      const names = memberNames(callee);
      if (names) {
        return (
          (names.object === "Bun" && names.property === "sleep") ||
          (timerPromiseNamespaces.has(names.object) &&
            TIMER_FUNCTIONS.has(names.property))
        );
      }
      const expression = unwrapExpression(callee);
      return (
        expression?.type === "Identifier" &&
        timerPromiseLocals.has(expression.name)
      );
    };

    return {
      CallExpression(node) {
        if (
          isSleep(node.callee) ||
          (isCallbackTimer(node.callee) && isInsidePromiseExecutor(node))
        ) {
          context.report({ message: MESSAGE, node: node.callee });
        }
      },
      ImportDeclaration(node) {
        const fromTimers = TIMER_PROMISES_MODULES.has(node.source.value);
        for (const specifier of node.specifiers) {
          if (fromTimers && specifier.type === "ImportNamespaceSpecifier") {
            timerPromiseNamespaces.add(specifier.local.name);
          } else if (specifier.type === "ImportSpecifier") {
            const imported = getPropertyName(specifier.imported) ?? "";
            if (
              (fromTimers && TIMER_FUNCTIONS.has(imported)) ||
              (node.source.value === "bun" && imported === "sleep")
            ) {
              timerPromiseLocals.add(specifier.local.name);
            }
          }
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Disallow real-clock waits in tests; await the milestone or advance fake timers instead.",
    },
    type: "problem",
  },
});
