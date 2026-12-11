import { defineRule } from "@oxlint/plugins";

import { isStringLiteral, memberNames, unwrapExpression } from "../utils.ts";

const MODULE_MOCKS = new Set(["mock.module", "vi.doMock", "vi.mock"]);
// Relative and absolute paths, the apps' `@/` and `~/` aliases, package
// imports (`#...`) and the workspace packages.
const OWN_MODULE_PATTERN = /^(?:\.{1,2}\/|\/|[@~]\/|#|@repo\/)/u;

const MESSAGE =
  "Mock only outside systems, such as the network, Electron or the filesystem. Run this repo's own module for real, or inject the outside system it wraps.";

const specifier = (node: unknown): string | null => {
  const argument = unwrapExpression(node);
  if (argument?.type === "ImportExpression") {
    return specifier(argument.source);
  }
  return argument?.type === "Literal" && isStringLiteral(argument)
    ? String(argument.value)
    : null;
};

export default defineRule({
  create(context) {
    return {
      CallExpression(node) {
        const names = memberNames(node.callee);
        if (!(names && MODULE_MOCKS.has(`${names.object}.${names.property}`))) {
          return;
        }
        if (OWN_MODULE_PATTERN.test(specifier(node.arguments[0]) ?? "")) {
          context.report({ message: MESSAGE, node });
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Disallow mocking a module by relative path, app alias or workspace package.",
    },
    type: "suggestion",
  },
});
