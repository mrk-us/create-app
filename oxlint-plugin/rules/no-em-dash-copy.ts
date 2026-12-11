import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

// Built from its code point so this file holds no em dash of its own.
const EM_DASH = String.fromCodePoint(0x20_14);

const MESSAGE =
  "No em dashes in product copy. Use a period, comma, colon, or parentheses instead.";

// Comments are not product copy, so only string and JSX text nodes are checked.
export default defineRule({
  create(context) {
    const check = (node: ESTree.Node, text: string | null | undefined) => {
      if (text?.includes(EM_DASH)) {
        context.report({ message: MESSAGE, node });
      }
    };
    return {
      JSXText(node) {
        check(node, node.value);
      },
      Literal(node) {
        if (typeof node.value === "string") {
          check(node, node.value);
        }
      },
      TemplateElement(node) {
        check(node, node.value.cooked);
      },
    };
  },
  meta: {
    docs: {
      description:
        "Disallow em dashes in strings and JSX text that users or agents read.",
    },
    type: "suggestion",
  },
});
