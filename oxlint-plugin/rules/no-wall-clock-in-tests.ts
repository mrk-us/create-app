import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import {
  TEST_FILE_PATTERN,
  getPropertyName,
  isIdentifier,
  isStringLiteral,
  unwrapExpression,
} from "../utils.ts";

const WALL_CLOCK_CALLS = new Set([
  "Date.now",
  "performance.now",
  "process.hrtime",
  "process.hrtime.bigint",
]);
const VI_MOCKING_FUNCTIONS = new Set(["fn", "mock", "setSystemTime", "spyOn"]);
const MOCK_METHODS = new Set([
  "mockImplementation",
  "mockImplementationOnce",
  "mockResolvedValue",
  "mockResolvedValueOnce",
  "mockReturnValue",
  "mockReturnValueOnce",
]);

const MESSAGE =
  "Wall-clock reading in a test; elapsed-time assertions pass or fail with runner load. Set the system time with fake timers, or use a fixed epoch. Benchmarks live behind an env gate.";

const memberPath = (node: unknown): string | null => {
  const expression = unwrapExpression(node);
  if (expression?.type === "Identifier") {
    return expression.name;
  }
  if (expression?.type !== "MemberExpression") {
    return null;
  }
  // `Date[now]` with a variable key is unknowable; only a literal key names a member.
  if (expression.computed && !isStringLiteral(expression.property)) {
    return null;
  }
  const object = memberPath(expression.object);
  const property = getPropertyName(expression.property);
  return object !== null && property !== null ? `${object}.${property}` : null;
};

const isMockingCall = (callee: unknown): boolean => {
  const expression = unwrapExpression(callee);
  if (expression?.type !== "MemberExpression") {
    return false;
  }
  const property = getPropertyName(expression.property) ?? "";
  return (
    MOCK_METHODS.has(property) ||
    (VI_MOCKING_FUNCTIONS.has(property) &&
      isIdentifier(expression.object, "vi"))
  );
};

// Readings that feed a mock (or live in a vi.mock factory) seed fake time
// rather than measure the runner, so they stay allowed.
const isMockArgument = (node: ESTree.Node): boolean => {
  let child: ESTree.Node = node;
  let current = node.parent;
  while (current) {
    if (
      current.type === "CallExpression" &&
      current.callee !== child &&
      isMockingCall(current.callee)
    ) {
      return true;
    }
    child = current;
    current = current.parent;
  }
  return false;
};

export default defineRule({
  create(context) {
    if (!TEST_FILE_PATTERN.test(context.filename)) {
      return {};
    }
    return {
      CallExpression(node) {
        if (
          WALL_CLOCK_CALLS.has(memberPath(node.callee) ?? "") &&
          !isMockArgument(node)
        ) {
          context.report({ message: MESSAGE, node });
        }
      },
      NewExpression(node) {
        if (
          node.arguments.length === 0 &&
          isIdentifier(node.callee, "Date") &&
          !isMockArgument(node)
        ) {
          context.report({ message: MESSAGE, node });
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Disallow wall-clock readings (Date.now, new Date(), performance.now, process.hrtime) in tests.",
    },
    type: "problem",
  },
});
