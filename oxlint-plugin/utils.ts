import type { ESTree } from "@oxlint/plugins";

export const TEST_FILE_PATTERN = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;

type ExpressionWrapper =
  | ESTree.ChainExpression
  | ESTree.ParenthesizedExpression
  | ESTree.TSNonNullExpression
  | ESTree.TSAsExpression
  | ESTree.TSTypeAssertion;

export const asNode = (value: unknown): ESTree.Node | null =>
  typeof value === "object" &&
  value !== null &&
  "type" in value &&
  typeof value.type === "string"
    ? (value as ESTree.Node)
    : null;

const isExpressionWrapper = (node: ESTree.Node): node is ExpressionWrapper =>
  node.type === "ChainExpression" ||
  node.type === "ParenthesizedExpression" ||
  node.type === "TSNonNullExpression" ||
  node.type === "TSAsExpression" ||
  node.type === "TSTypeAssertion";

export const unwrapExpression = (node: unknown): ESTree.Node | null => {
  let current = asNode(node);
  while (current && isExpressionWrapper(current)) {
    current = asNode(current.expression);
  }
  return current;
};

export const getPropertyName = (node: unknown): string | null => {
  const expression = asNode(node);
  if (
    expression?.type === "Identifier" ||
    expression?.type === "PrivateIdentifier"
  ) {
    return expression.name;
  }
  return expression?.type === "Literal" && typeof expression.value === "string"
    ? expression.value
    : null;
};

export const isIdentifier = (node: unknown, name: string): boolean => {
  const expression = unwrapExpression(node);
  return expression?.type === "Identifier" && expression.name === name;
};

export const isStringLiteral = (node: unknown): boolean => {
  const expression = unwrapExpression(node);
  return expression?.type === "Literal" && typeof expression.value === "string";
};

/** The `object` and `property` names of a call such as `Promise.resolve`. */
export const memberNames = (
  node: unknown
): { object: string; property: string } | null => {
  const expression = unwrapExpression(node);
  if (expression?.type !== "MemberExpression") {
    return null;
  }
  const object = unwrapExpression(expression.object);
  const property = getPropertyName(expression.property);
  return object?.type === "Identifier" && property !== null
    ? { object: object.name, property }
    : null;
};
