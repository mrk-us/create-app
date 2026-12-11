import { defineRule } from "@oxlint/plugins";

import { getPropertyName, memberNames, unwrapExpression } from "../utils.ts";

const MESSAGE =
  "Pass a child process only the variables it needs. Build `env` from named variables instead of the whole process.env, which carries every credential this process holds.";

const isProcessEnv = (node: unknown) => {
  const expression = unwrapExpression(node);
  if (expression?.type !== "MemberExpression" || expression.computed) {
    return false;
  }
  const names = memberNames(expression);
  return names?.object === "process" && names.property === "env";
};

const passesWholeEnv = (value: unknown) => {
  const expression = unwrapExpression(value);
  return (
    isProcessEnv(expression) ||
    (expression?.type === "ObjectExpression" &&
      expression.properties.some(
        (property) =>
          property.type === "SpreadElement" && isProcessEnv(property.argument)
      ))
  );
};

export default defineRule({
  create(context) {
    return {
      Property(node) {
        if (node.computed) {
          return;
        }
        const key = getPropertyName(node.key);
        const isExtendEnv =
          key === "extendEnv" &&
          node.value.type === "Literal" &&
          node.value.value === true;
        if (isExtendEnv || (key === "env" && passesWholeEnv(node.value))) {
          context.report({ message: MESSAGE, node });
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Disallow handing a child process the whole process.env, through `env` or `extendEnv: true`.",
    },
    type: "problem",
  },
});
