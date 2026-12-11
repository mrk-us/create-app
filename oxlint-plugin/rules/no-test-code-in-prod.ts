import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

const NON_PROD_FILE =
  /(?:^|\/)(?:__tests__|tests?|testing|testkit|fixtures|scripts)(?:\/|$)|\.(?:test|spec|testkit|setup|config|fixtures?)\.[cm]?[jt]sx?$|(?:^|\/)(?:testing|test-setup|fake-[^/]+)\.[cm]?[jt]sx?$|-testing\.[cm]?[jt]sx?$/u;

const TEST_IMPORT_SPECIFIER =
  /(?:^|\/)(?:__tests__|tests?|testing|testkit|fixtures)(?:\/|$)|\.(?:test|spec|testkit|setup|fixtures?)(?:\.[cm]?[jt]sx?)?$|(?:^|\/)(?:testing|test-setup|fake-[^/]+)(?:\.[cm]?[jt]sx?)?$|-testing(?:\.[cm]?[jt]sx?)?$/u;

const TEST_EXPORT_NAME =
  /^(?:layer(?:Test|Fake|Mock|Stub)|(?:Fake|Mock|Stub)[A-Z]|(?:make|create)(?:Test|Fake|Mock|Stub)[A-Z])|(?:Test|Fake|Mock|Stub)Layer$|[a-z0-9](?:Fake|Mock|Stub)$/u;

const declaredNames = (
  declaration: ESTree.Declaration
): readonly ESTree.BindingIdentifier[] => {
  if (declaration.type === "VariableDeclaration") {
    return declaration.declarations.flatMap((declarator) =>
      declarator.id.type === "Identifier" ? [declarator.id] : []
    );
  }
  if (
    (declaration.type === "FunctionDeclaration" ||
      declaration.type === "ClassDeclaration" ||
      declaration.type === "TSTypeAliasDeclaration" ||
      declaration.type === "TSInterfaceDeclaration" ||
      declaration.type === "TSEnumDeclaration") &&
    declaration.id !== null
  ) {
    return [declaration.id];
  }
  return [];
};

const exportedName = (node: ESTree.ModuleExportName): string =>
  node.type === "Literal" ? node.value : node.name;

export default defineRule({
  create(context) {
    const filename = (context.physicalFilename || context.filename).replaceAll(
      "\\",
      "/"
    );
    if (NON_PROD_FILE.test(filename)) {
      return {};
    }

    const checkSource = (source: ESTree.StringLiteral | null | undefined) => {
      if (
        source !== null &&
        source !== undefined &&
        TEST_IMPORT_SPECIFIER.test(source.value)
      ) {
        context.report({
          data: { source: source.value },
          messageId: "testImport",
          node: source,
        });
      }
    };

    return {
      ExportAllDeclaration(node) {
        checkSource(node.source);
      },
      ExportNamedDeclaration(node) {
        checkSource(node.source);
        if (node.declaration !== null) {
          for (const identifier of declaredNames(node.declaration)) {
            if (TEST_EXPORT_NAME.test(identifier.name)) {
              context.report({
                data: { name: identifier.name },
                messageId: "testExport",
                node: identifier,
              });
            }
          }
        }
        for (const specifier of node.specifiers) {
          const name = exportedName(specifier.exported);
          if (TEST_EXPORT_NAME.test(name)) {
            context.report({
              data: { name },
              messageId: "testExport",
              node: specifier.exported,
            });
          }
        }
      },
      ImportDeclaration(node) {
        checkSource(node.source);
      },
      ImportExpression(node) {
        if (
          node.source.type === "Literal" &&
          typeof node.source.value === "string" &&
          TEST_IMPORT_SPECIFIER.test(node.source.value)
        ) {
          context.report({
            data: { source: node.source.value },
            messageId: "testImport",
            node: node.source,
          });
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Disallow production files from importing test modules or exporting test doubles.",
    },
    messages: {
      testExport:
        "`{{name}}` looks like a test double exported from production source. Move it to a `.testkit.ts`, `testing.ts`, or `test/` helper module.",
      testImport:
        "Production source imports test module `{{source}}`. Keep test helpers and fakes confined to tests and scripts.",
    },
    type: "problem",
  },
});
