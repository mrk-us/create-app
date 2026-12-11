import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import {
  TEST_FILE_PATTERN,
  asNode,
  isIdentifier,
  memberNames,
  unwrapExpression,
} from "../utils.ts";

const FUNCTIONS = new Set([
  "ArrowFunctionExpression",
  "FunctionExpression",
  "FunctionDeclaration",
]);
const COUNTER_OPERATORS = new Set(["<", "<=", ">", ">="]);
const TIMERS = new Set(["setImmediate", "setTimeout"]);
const MESSAGE =
  "Polling loop in a test. Spinning on timers or microtasks is scheduler- and load-dependent. Await the promise or event that marks the milestone.";

type LoopNode =
  | ESTree.ForStatement
  | ESTree.WhileStatement
  | ESTree.DoWhileStatement;

// Visits `node` and its descendants, skipping nested functions: a wait or exit
// inside a callback runs on the callback's schedule, not the loop's.
const someDescendant = (
  value: unknown,
  match: (node: ESTree.Node) => boolean
): boolean => {
  if (Array.isArray(value)) {
    return value.some((child) => someDescendant(child, match));
  }
  const node = asNode(value);
  if (!node) {
    return false;
  }
  if (match(node)) {
    return true;
  }
  if (FUNCTIONS.has(node.type)) {
    return false;
  }
  return Object.entries(node).some(
    ([key, child]) => key !== "parent" && someDescendant(child, match)
  );
};

const isTimerReference = (node: unknown): boolean => {
  const expression = unwrapExpression(node);
  return expression?.type === "Identifier" && TIMERS.has(expression.name);
};

const isTimerCall = (node: ESTree.Node): boolean =>
  node.type === "CallExpression" && isTimerReference(node.callee);

// `Promise.resolve()`, or a `new Promise` whose executor schedules a timer.
const isTickPromise = (node: unknown): boolean => {
  const expression = unwrapExpression(node);
  if (expression?.type === "CallExpression") {
    const names = memberNames(expression.callee);
    return names?.object === "Promise" && names.property === "resolve";
  }
  if (
    expression?.type !== "NewExpression" ||
    !isIdentifier(expression.callee, "Promise")
  ) {
    return false;
  }
  const [executor] = expression.arguments;
  return (
    isTimerReference(executor) ||
    (executor?.type === "ArrowFunctionExpression" &&
      someDescendant(executor.body, isTimerCall)) ||
    (executor?.type === "FunctionExpression" &&
      someDescendant(executor.body, isTimerCall))
  );
};

const isWait = (node: ESTree.Node): boolean =>
  (node.type === "AwaitExpression" && isTickPromise(node.argument)) ||
  (node.type === "NewExpression" && isTickPromise(node)) ||
  (node.type === "CallExpression" && isIdentifier(node.callee, "setImmediate"));

const hasConditionalExit = (body: ESTree.Node): boolean =>
  someDescendant(
    body,
    (node) =>
      node.type === "IfStatement" &&
      someDescendant(
        [node.consequent, node.alternate],
        (child) =>
          child.type === "ReturnStatement" ||
          child.type === "BreakStatement" ||
          child.type === "ThrowStatement"
      )
  );

const isNumericBound = (node: unknown): boolean => {
  const expression = unwrapExpression(node);
  return (
    expression?.type === "Identifier" ||
    (expression?.type === "Literal" && typeof expression.value === "number")
  );
};

const updatesCounter = (node: unknown, name: string): boolean =>
  someDescendant(
    node,
    (child) =>
      (child.type === "UpdateExpression" &&
        isIdentifier(child.argument, name)) ||
      (child.type === "AssignmentExpression" &&
        (child.operator === "+=" || child.operator === "-=") &&
        isIdentifier(child.left, name))
  );

// A bare counter (`i < 3`, `attempt < max`) that the loop itself advances
// bounds the loop without asking anything about the system under test.
// `events.length < 1` or a counter nobody increments is a predicate.
const isCounterTest = (loop: LoopNode): boolean => {
  const expression = unwrapExpression(loop.test);
  if (
    expression?.type !== "BinaryExpression" ||
    !COUNTER_OPERATORS.has(expression.operator)
  ) {
    return false;
  }
  const { left, right } = expression;
  const advances = [
    loop.body,
    loop.type === "ForStatement" ? loop.update : null,
  ];
  return [
    [left, right],
    [right, left],
  ].some(([counter, bound]) => {
    const name = unwrapExpression(counter);
    return (
      name?.type === "Identifier" &&
      isNumericBound(bound) &&
      updatesCounter(advances, name.name)
    );
  });
};

const isTrueLiteral = (test: ESTree.Expression): boolean => {
  const expression = unwrapExpression(test);
  return expression?.type === "Literal" && expression.value === true;
};

// A loop polls when a predicate decides whether it continues: a conditional exit in the body,
// or a test that is neither `true` nor a counter the loop advances. A fixed-count flush is
// not polling, so code after the loop is ignored.
const hasPredicateExit = (loop: LoopNode): boolean =>
  hasConditionalExit(loop.body) ||
  (loop.test !== null && !isTrueLiteral(loop.test) && !isCounterTest(loop));

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow loops in tests that spin on timers or microtasks until a predicate holds; await the milestone instead.",
    },
    schema: [],
  },
  create(context) {
    if (!TEST_FILE_PATTERN.test(context.filename)) {
      return {};
    }

    const check = (loop: LoopNode) => {
      if (!someDescendant(loop.body, isWait)) {
        return;
      }
      if (!hasPredicateExit(loop)) {
        return;
      }
      context.report({ node: loop, message: MESSAGE });
    };

    return {
      ForStatement: check,
      WhileStatement: check,
      DoWhileStatement: check,
    };
  },
});
