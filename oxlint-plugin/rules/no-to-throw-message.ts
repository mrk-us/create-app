import { defineRule } from "@oxlint/plugins";

import { getPropertyName, unwrapExpression } from "../utils.ts";

const THROW_MATCHERS = new Set(["toThrow", "toThrowError"]);

const MESSAGE =
  "Assert the error's type or code, not its message: pass the error class to toThrow, or match the code with toMatchObject. Messages are copy and change for reasons callers never see.";

const isMessage = (node: unknown) => {
  const expected = unwrapExpression(node);
  return (
    expected?.type === "TemplateLiteral" ||
    (expected?.type === "Literal" &&
      (typeof expected.value === "string" || "regex" in expected))
  );
};

export default defineRule({
  create(context) {
    return {
      CallExpression(node) {
        const callee = unwrapExpression(node.callee);
        if (
          callee?.type === "MemberExpression" &&
          THROW_MATCHERS.has(getPropertyName(callee.property) ?? "") &&
          isMessage(node.arguments[0])
        ) {
          context.report({ message: MESSAGE, node });
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Disallow toThrow and toThrowError with a message string, template or regex.",
    },
    type: "suggestion",
  },
});
