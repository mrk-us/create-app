import { defineRule } from "@oxlint/plugins";
import type { ESTree, SourceCode } from "@oxlint/plugins";

import { resolveVariable } from "../shared/scope.ts";

type Polarity = "dev" | "not-dev" | null;
type FunctionNode = ESTree.ArrowFunctionExpression | ESTree.Function;

const modeVariables: ReadonlySet<string> = new Set([
  "NODE_ENV",
  "APP_ENV",
  "ENV",
  "ENVIRONMENT",
  "MODE",
  "VITE_MODE",
  "VERCEL_ENV",
  "BABEL_ENV",
]);
const developmentModes: ReadonlySet<string> = new Set([
  "development",
  "dev",
  "local",
]);
const productionModes: ReadonlySet<string> = new Set(["production", "prod"]);

const fakeWords: ReadonlySet<string> = new Set([
  "canned",
  "dummy",
  "fake",
  "faker",
  "fakes",
  "fixture",
  "fixtures",
  "hardcoded",
  "mock",
  "mocked",
  "mocks",
  "placeholder",
  "stub",
  "stubbed",
  "stubs",
]);

const successKeys: ReadonlySet<string> = new Set([
  "allowed",
  "approved",
  "authenticated",
  "authorized",
  "isValid",
  "ok",
  "success",
  "valid",
  "verified",
]);

const verdictWords: ReadonlySet<string> = new Set([
  "allowed",
  "auth",
  "authenticate",
  "authenticated",
  "authorize",
  "authorized",
  "captcha",
  "check",
  "permission",
  "permissions",
  "permitted",
  "signature",
  "validate",
  "valid",
  "verify",
  "verified",
]);

const throwingCheckVerbs: ReadonlySet<string> = new Set([
  "assert",
  "authenticate",
  "authorize",
  "ensure",
  "guard",
  "require",
  "validate",
  "verify",
]);

const nonProductionFile =
  /(?:^|\/)(?:__tests__|__specs__|tests?|specs?|e2e|cypress|playwright|__mocks__|__fixtures__|mocks?|fixtures?|stories|storybook|\.storybook|seeds?|seeders|examples?|demos?|playground|sandbox|msw|scripts?|dev|devtools?)\/|\.(?:test|spec|e2e|cy|stories|story|mock|mocks|fixture|fixtures|seed|config|dev)\.[cm]?[jt]sx?$|(?:^|\/)(?:seeds?|setup-?tests?|test-?setup|test-?utils?|test-?helpers?)\.[cm]?[jt]sx?$/u;

const CAMEL_BOUNDARY = /(?<left>[a-z0-9])(?<right>[A-Z])/gu;
const ACRONYM_BOUNDARY = /(?<left>[A-Z])(?<right>[A-Z][a-z])/gu;
const NON_ALNUM = /[^a-z0-9]+/u;
const WHITESPACE = /\s+/gu;

const words = (name: string): readonly string[] =>
  name
    .replaceAll(CAMEL_BOUNDARY, "$<left> $<right>")
    .replaceAll(ACRONYM_BOUNDARY, "$<left> $<right>")
    .toLowerCase()
    .split(NON_ALNUM)
    .filter((word) => word.length > 0);

const hasWord = (name: string, set: ReadonlySet<string>): boolean =>
  words(name).some((word) => set.has(word));

const unwrap = (node: ESTree.Node): ESTree.Node => {
  let current = node;
  while (
    current.type === "ParenthesizedExpression" ||
    current.type === "TSAsExpression" ||
    current.type === "TSSatisfiesExpression" ||
    current.type === "TSTypeAssertion" ||
    current.type === "TSNonNullExpression" ||
    current.type === "ChainExpression"
  ) {
    current = current.expression;
  }
  return current;
};

const staticPropertyName = (node: ESTree.MemberExpression): string | null => {
  if (!node.computed && node.property.type === "Identifier") {
    return node.property.name;
  }
  if (
    node.computed &&
    node.property.type === "Literal" &&
    typeof node.property.value === "string"
  ) {
    return node.property.value;
  }
  return null;
};

const isImportMeta = (node: ESTree.Node): boolean =>
  node.type === "MetaProperty" &&
  node.meta.name === "import" &&
  node.property.name === "meta";

const envVariable = (node: ESTree.Node): string | null => {
  const member = unwrap(node);
  if (member.type !== "MemberExpression") {
    return null;
  }
  const name = staticPropertyName(member);
  const object = unwrap(member.object);
  if (
    name === null ||
    object.type !== "MemberExpression" ||
    staticPropertyName(object) !== "env"
  ) {
    return null;
  }
  const root = unwrap(object.object);
  if (root.type === "Identifier" && root.name === "process") {
    return name;
  }
  return isImportMeta(root) ? name : null;
};

const stringValue = (node: ESTree.Node): string | null => {
  const value = unwrap(node);
  if (value.type === "Literal" && typeof value.value === "string") {
    return value.value;
  }
  if (value.type === "TemplateLiteral" && value.expressions.length === 0) {
    return value.quasis[0]?.value.cooked ?? null;
  }
  return null;
};

const flip = (polarity: Polarity): Polarity => {
  if (polarity === "dev") {
    return "not-dev";
  }
  return polarity === "not-dev" ? "dev" : null;
};

const onlyReturnedExpression = (fn: FunctionNode): ESTree.Node | null => {
  if (fn.body === null || fn.body === undefined) {
    return null;
  }
  if (fn.body.type !== "BlockStatement") {
    return fn.body;
  }
  const [only] = fn.body.body;
  return fn.body.body.length === 1 &&
    only?.type === "ReturnStatement" &&
    only.argument !== null
    ? only.argument
    : null;
};

const constInitializer = (
  sourceCode: SourceCode,
  identifier: ESTree.Node & { readonly name: string }
): ESTree.Node | null => {
  const variable = resolveVariable(sourceCode, identifier);
  const definition = variable?.defs[0];
  if (
    variable === null ||
    definition?.type !== "Variable" ||
    definition.node.type !== "VariableDeclarator"
  ) {
    return null;
  }
  if (
    variable.references.some(
      (reference) => reference.isWrite() && !reference.init
    )
  ) {
    return null;
  }
  return definition.node.init;
};

const memberPolarity = (node: ESTree.MemberExpression): Polarity => {
  const name = envVariable(node);
  const object = unwrap(node.object);
  const fromImportMeta =
    object.type === "MemberExpression" && isImportMeta(unwrap(object.object));
  if (fromImportMeta && name === "DEV") {
    return "dev";
  }
  if (fromImportMeta && name === "PROD") {
    return "not-dev";
  }
  return null;
};

const binaryPolarity = (
  node: ESTree.BinaryExpression | ESTree.PrivateInExpression
): Polarity => {
  if (!["===", "==", "!==", "!="].includes(node.operator)) {
    return null;
  }
  const equal = node.operator === "===" || node.operator === "==";
  for (const [left, right] of [
    [node.left, node.right],
    [node.right, node.left],
  ] as const) {
    const variable = envVariable(left);
    const mode = stringValue(right);
    if (variable === null || mode === null || !modeVariables.has(variable)) {
      continue;
    }
    if (developmentModes.has(mode)) {
      return equal ? "dev" : "not-dev";
    }
    if (productionModes.has(mode)) {
      return equal ? "not-dev" : "dev";
    }
  }
  return null;
};

const callPolarity = (
  node: ESTree.CallExpression,
  sourceCode: SourceCode,
  depth: number
): Polarity => {
  if (node.arguments.length > 0 || node.callee.type !== "Identifier") {
    return null;
  }
  const variable = resolveVariable(sourceCode, node.callee);
  const definition = variable?.defs[0];
  let fn: FunctionNode | null = null;
  if (
    definition?.type === "FunctionName" &&
    definition.node.type === "FunctionDeclaration"
  ) {
    fn = definition.node;
  } else if (
    definition?.type === "Variable" &&
    definition.node.type === "VariableDeclarator"
  ) {
    const { init } = definition.node;
    if (
      init?.type === "ArrowFunctionExpression" ||
      init?.type === "FunctionExpression"
    ) {
      fn = init;
    }
  }
  const returned = fn === null ? null : onlyReturnedExpression(fn);
  return returned === null ? null : polarityOf(returned, sourceCode, depth + 1);
};

const logicalPolarity = (
  node: ESTree.LogicalExpression,
  sourceCode: SourceCode,
  depth: number
): Polarity => {
  const left = polarityOf(node.left, sourceCode, depth + 1);
  const right = polarityOf(node.right, sourceCode, depth + 1);
  if (node.operator === "&&") {
    return left === "dev" || right === "dev" ? "dev" : null;
  }
  if (node.operator === "||") {
    if (left === null) {
      return right;
    }
    return right === null || right === left ? left : null;
  }
  return null;
};

const polarityOf = (
  expression: ESTree.Node,
  sourceCode: SourceCode,
  depth = 0
): Polarity => {
  if (depth > 3) {
    return null;
  }
  const node = unwrap(expression);
  if (node.type === "MemberExpression") {
    return memberPolarity(node);
  }
  switch (node.type) {
    case "Identifier": {
      if (node.name === "__DEV__") {
        return resolveVariable(sourceCode, node) === null ? "dev" : null;
      }
      const init = constInitializer(sourceCode, node);
      return init === null ? null : polarityOf(init, sourceCode, depth + 1);
    }
    case "UnaryExpression": {
      return node.operator === "!"
        ? flip(polarityOf(node.argument, sourceCode, depth + 1))
        : null;
    }
    case "BinaryExpression": {
      return binaryPolarity(node);
    }
    case "LogicalExpression": {
      return logicalPolarity(node, sourceCode, depth);
    }
    case "CallExpression": {
      return callPolarity(node, sourceCode, depth);
    }
    default: {
      return null;
    }
  }
};

const isCannedIdentifier = (
  node: ESTree.Node & { readonly name: string },
  sourceCode: SourceCode,
  depth: number
): boolean => {
  if (node.name === "undefined") {
    return true;
  }
  const variable = resolveVariable(sourceCode, node);
  const definition = variable?.defs[0];
  if (
    definition?.type !== "Variable" ||
    definition.node.type !== "VariableDeclarator"
  ) {
    return false;
  }
  const declaration = definition.node.parent;
  return (
    declaration?.type === "VariableDeclaration" &&
    declaration.kind === "const" &&
    isCanned(definition.node.init, sourceCode, depth + 1)
  );
};

const isCanned = (
  expression: ESTree.Node | null | undefined,
  sourceCode: SourceCode,
  depth = 0
): boolean => {
  if (expression === null || expression === undefined || depth > 6) {
    return false;
  }
  const node = unwrap(expression);
  switch (node.type) {
    case "Literal": {
      return !(
        "regex" in node &&
        node.regex !== undefined &&
        node.regex !== null
      );
    }
    case "TemplateLiteral": {
      return node.expressions.length === 0;
    }
    case "Identifier": {
      return isCannedIdentifier(node, sourceCode, depth);
    }
    case "UnaryExpression": {
      return isCanned(node.argument, sourceCode, depth + 1);
    }
    case "ArrayExpression": {
      return node.elements.every(
        (element) =>
          element !== null &&
          element.type !== "SpreadElement" &&
          isCanned(element, sourceCode, depth + 1)
      );
    }
    case "ObjectExpression": {
      return node.properties.every(
        (property) =>
          property.type === "Property" &&
          !property.computed &&
          isCanned(property.value, sourceCode, depth + 1)
      );
    }
    default: {
      return false;
    }
  }
};

const valueName = (node: ESTree.Node): string | null => {
  if (node.type === "Identifier") {
    return node.name;
  }
  if (node.type === "MemberExpression") {
    const names = [
      staticPropertyName(node),
      valueName(unwrap(node.object)),
    ].filter((name) => name !== null);
    return names.length === 0 ? null : names.join("_");
  }
  if (node.type === "CallExpression" || node.type === "NewExpression") {
    return valueName(unwrap(node.callee));
  }
  return null;
};

const keyName = (key: ESTree.Node): string | null => {
  if (key.type === "Identifier") {
    return key.name;
  }
  return key.type === "Literal" && typeof key.value === "string"
    ? key.value
    : null;
};

const isSuccessObject = (node: ESTree.ObjectExpression): boolean =>
  node.properties.some((property) => {
    if (property.type !== "Property" || property.computed) {
      return false;
    }
    const key = keyName(property.key);
    const value = unwrap(property.value);
    return (
      key !== null &&
      successKeys.has(key) &&
      value.type === "Literal" &&
      value.value === true
    );
  });

const wrappedFabricated = (
  node: ESTree.CallExpression | ESTree.NewExpression,
  sourceCode: SourceCode,
  depth: number
): string | null => {
  const callee = unwrap(node.callee);
  let method: string | null = null;
  if (callee.type === "MemberExpression") {
    method = staticPropertyName(callee);
  } else if (callee.type === "Identifier") {
    method = callee.name;
  }
  const [first] = node.arguments;
  const wraps =
    method === "json" ||
    method === "resolve" ||
    (node.type === "NewExpression" && method === "Response");
  if (wraps && first !== undefined && first.type !== "SpreadElement") {
    return fabricated(first, sourceCode, depth + 1);
  }
  return null;
};

const fabricated = (
  expression: ESTree.Node,
  sourceCode: SourceCode,
  depth = 0
): string | null => {
  if (depth > 4) {
    return null;
  }
  const node = unwrap(expression);
  if (node.type === "AwaitExpression") {
    return fabricated(node.argument, sourceCode, depth + 1);
  }
  if (node.type === "ObjectExpression" && isSuccessObject(node)) {
    return "a success result";
  }
  if (node.type === "CallExpression" || node.type === "NewExpression") {
    const inner = wrappedFabricated(node, sourceCode, depth);
    if (inner !== null) {
      return inner;
    }
  }
  const name = valueName(node);
  if (name !== null && hasWord(name, fakeWords)) {
    return `fake data (\`${name}\`)`;
  }
  if (
    (node.type === "ObjectExpression" && node.properties.length > 0) ||
    (node.type === "ArrayExpression" && node.elements.length > 0)
  ) {
    return isCanned(node, sourceCode) ? "hard-coded data" : null;
  }
  return null;
};

const isFunctionNode = (node: ESTree.Node): node is FunctionNode =>
  node.type === "ArrowFunctionExpression" ||
  node.type === "FunctionExpression" ||
  node.type === "FunctionDeclaration";

const enclosingFunction = (node: ESTree.Node): FunctionNode | null => {
  let current = node.parent;
  while (current !== null && current !== undefined) {
    if (isFunctionNode(current)) {
      return current;
    }
    current = current.parent;
  }
  return null;
};

const functionName = (fn: FunctionNode): string | null => {
  if (
    fn.type !== "ArrowFunctionExpression" &&
    fn.id !== null &&
    fn.id !== undefined
  ) {
    return fn.id.name;
  }
  const { parent } = fn;
  if (
    parent?.type === "VariableDeclarator" &&
    parent.id.type === "Identifier"
  ) {
    return parent.id.name;
  }
  if (
    (parent?.type === "MethodDefinition" ||
      parent?.type === "Property" ||
      parent?.type === "PropertyDefinition") &&
    !parent.computed
  ) {
    return keyName(parent.key);
  }
  return null;
};

const skippedKeys: ReadonlySet<string> = new Set([
  "parent",
  "loc",
  "range",
  "start",
  "end",
]);

const isNode = (value: unknown): value is ESTree.Node =>
  typeof value === "object" &&
  value !== null &&
  "type" in value &&
  typeof value.type === "string";

const ownReturns = (
  node: ESTree.Node,
  out: ESTree.ReturnStatement[] = []
): ESTree.ReturnStatement[] => {
  if (node.type === "ReturnStatement") {
    out.push(node);
    return out;
  }
  for (const [key, value] of Object.entries(node)) {
    if (skippedKeys.has(key)) {
      continue;
    }
    for (const child of Array.isArray(value) ? value : [value]) {
      if (isNode(child) && !isFunctionNode(child)) {
        ownReturns(child, out);
      }
    }
  }
  return out;
};

const branchStatements = (
  node: ESTree.Node | null | undefined,
  out: ESTree.Node[] = []
): ESTree.Node[] => {
  if (node === null || node === undefined) {
    return out;
  }
  switch (node.type) {
    case "BlockStatement": {
      for (const statement of node.body) {
        branchStatements(statement, out);
      }
      return out;
    }
    case "IfStatement": {
      branchStatements(node.consequent, out);
      branchStatements(node.alternate, out);
      return out;
    }
    case "TryStatement": {
      branchStatements(node.block, out);
      return out;
    }
    default: {
      out.push(node);
      return out;
    }
  }
};

const isConstantSelector = (
  fn: FunctionNode,
  branchReturns: ReadonlySet<ESTree.ReturnStatement>,
  sourceCode: SourceCode
): boolean => {
  if (
    fn.body === null ||
    fn.body === undefined ||
    fn.body.type !== "BlockStatement"
  ) {
    return false;
  }
  const others = ownReturns(fn.body).filter(
    (statement) => !branchReturns.has(statement)
  );
  return (
    others.length > 0 &&
    others.every(
      (statement) =>
        statement.argument !== null && isCanned(statement.argument, sourceCode)
    )
  );
};

const isNullish = (node: ESTree.Node | null): boolean => {
  if (node === null) {
    return true;
  }
  const value = unwrap(node);
  return (
    (value.type === "Identifier" && value.name === "undefined") ||
    (value.type === "Literal" && value.value === null)
  );
};

const isTrue = (node: ESTree.Node | null): boolean => {
  if (node === null) {
    return false;
  }
  const value = unwrap(node);
  return value.type === "Literal" && value.value === true;
};

const skipsCheck = (
  name: string | null,
  argument: ESTree.Node | null
): boolean => {
  if (name === null) {
    return false;
  }
  if (isTrue(argument)) {
    return hasWord(name, verdictWords);
  }
  const [verb] = words(name);
  return (
    isNullish(argument) && verb !== undefined && throwingCheckVerbs.has(verb)
  );
};

const conditionText = (
  sourceCode: SourceCode,
  condition: ESTree.Node
): string => {
  const text = sourceCode.getText(condition).replaceAll(WHITESPACE, " ");
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
};

export default defineRule({
  create(context) {
    const filename = (context.physicalFilename || context.filename)
      .replaceAll("\\", "/")
      .toLowerCase();
    if (nonProductionFile.test(filename)) {
      return {};
    }
    const { sourceCode } = context;

    const inspectBranch = (
      branch: ESTree.Node | null | undefined,
      condition: ESTree.Node,
      ifStatement: ESTree.IfStatement
    ): void => {
      const fn = enclosingFunction(ifStatement);
      const name = fn === null ? null : functionName(fn);
      const label = name === null ? "This function" : `\`${name}\``;
      const findings: {
        readonly messageId: "fakeResult" | "fakeValue" | "skippedCheck";
        readonly node: ESTree.Node;
        readonly what: string;
      }[] = [];
      const returns = new Set<ESTree.ReturnStatement>();
      for (const statement of branchStatements(branch)) {
        if (statement.type === "ReturnStatement" && fn !== null) {
          returns.add(statement);
          const what =
            statement.argument === null
              ? null
              : fabricated(statement.argument, sourceCode);
          if (what !== null) {
            findings.push({ messageId: "fakeResult", node: statement, what });
          } else if (skipsCheck(name, statement.argument)) {
            findings.push({
              messageId: "skippedCheck",
              node: statement,
              what: "",
            });
          }
        } else if (
          statement.type === "ExpressionStatement" &&
          statement.expression.type === "AssignmentExpression"
        ) {
          const what = fabricated(statement.expression.right, sourceCode);
          if (what !== null) {
            findings.push({ messageId: "fakeValue", node: statement, what });
          }
        }
      }
      if (findings.length === 0) {
        return;
      }
      if (
        fn !== null &&
        returns.size > 0 &&
        isConstantSelector(fn, returns, sourceCode)
      ) {
        return;
      }
      const text = conditionText(sourceCode, condition);
      for (const finding of findings) {
        context.report({
          data: { condition: text, name: label, what: finding.what },
          messageId: finding.messageId,
          node: finding.node,
        });
      }
    };

    return {
      ConditionalExpression(node) {
        const polarity = polarityOf(node.test, sourceCode);
        if (polarity === null) {
          return;
        }
        const devValue = polarity === "dev" ? node.consequent : node.alternate;
        const realValue = polarity === "dev" ? node.alternate : node.consequent;
        const what = fabricated(devValue, sourceCode);
        if (
          what === null ||
          isCanned(realValue, sourceCode) ||
          fabricated(realValue, sourceCode) !== null
        ) {
          return;
        }
        context.report({
          data: { condition: conditionText(sourceCode, node.test), what },
          messageId: "fakeValue",
          node: devValue,
        });
      },
      IfStatement(node) {
        const polarity = polarityOf(node.test, sourceCode);
        if (polarity === null) {
          return;
        }
        inspectBranch(
          polarity === "dev" ? node.consequent : node.alternate,
          node.test,
          node
        );
      },
    };
  },
  meta: {
    docs: {
      description:
        "Disallow production code that returns fake data or a success result, or skips a check, when it detects development mode.",
    },
    messages: {
      fakeResult:
        "{{name}} returns {{what}} in development (`{{condition}}`), so local runs never exercise the real code path. Remove the branch and make the real path work locally: run the dependency locally, or seed real data.",
      fakeValue:
        "This uses {{what}} in development (`{{condition}}`) instead of the real value, so local runs never exercise the real code path. Remove the branch and make the real path work locally: run the dependency locally, or seed real data.",
      skippedCheck:
        "{{name}} skips its check in development (`{{condition}}`), so the check never runs where the code is written and tested. Remove the branch and give development the credentials or local service the check needs.",
    },
    type: "problem",
  },
});
