import type { ESTree } from "@oxlint/plugins";

import {
  createTypeAliasEnvironment,
  hasVisibleTypeBinding,
  visibleTypeAlias,
} from "./type-alias-resolution.ts";
import type { TypeAliasEnvironment as LexicalTypeAliasEnvironment } from "./type-alias-resolution.ts";

const BUILT_INS = new Set([
  "Record",
  "Readonly",
  "Partial",
  "Required",
  "Pick",
  "Omit",
  "PropertyKey",
  "NonNullable",
]);
const TRANSPARENT_WRAPPERS = new Set([
  "Readonly",
  "Partial",
  "Required",
  "NonNullable",
]);

type TypeAliasEnvironment = ReadonlyMap<string, ESTree.TSType>;

interface ResolvedType {
  readonly substitutions: TypeAliasEnvironment;
  readonly type: ESTree.TSType;
}

interface UnsafeDictionary {
  readonly kind: "unsafe-dictionary";
  readonly unsafeValue: "any" | "empty-object" | "object" | "union" | "unknown";
}

export interface TypeEnvironment {
  readonly interfaces: ReadonlyMap<
    string,
    readonly ESTree.TSInterfaceDeclaration[]
  >;
  readonly typeAliases: LexicalTypeAliasEnvironment;
}

const declaredStatement = (statement: ESTree.Statement): ESTree.Node | null =>
  statement.type === "ExportNamedDeclaration" ||
  statement.type === "ExportDefaultDeclaration"
    ? (statement.declaration ?? null)
    : statement;

export const createTypeEnvironment = (
  program: ESTree.Program,
  visitorKeys: Readonly<Record<string, readonly string[]>>
): TypeEnvironment => {
  const interfaces = new Map<string, ESTree.TSInterfaceDeclaration[]>();

  for (const statement of program.body) {
    const declaration = declaredStatement(statement);
    if (declaration?.type !== "TSInterfaceDeclaration") {
      continue;
    }
    const declarations = interfaces.get(declaration.id.name) ?? [];
    declarations.push(declaration);
    interfaces.set(declaration.id.name, declarations);
  }

  return {
    interfaces,
    typeAliases: createTypeAliasEnvironment(program, visitorKeys),
  };
};

const typeReferenceName = (type: ESTree.TSTypeReference): string | null =>
  type.typeName.type === "Identifier" ? type.typeName.name : null;

const isBuiltIn = (
  name: string,
  use: ESTree.Node,
  environment: TypeEnvironment
): boolean =>
  BUILT_INS.has(name) &&
  !hasVisibleTypeBinding(name, use, environment.typeAliases);

const unwrapTransparentType = (type: ESTree.TSType): ESTree.TSType => {
  let current = type;
  while (
    current.type === "TSParenthesizedType" ||
    (current.type === "TSTypeOperator" && current.operator === "readonly")
  ) {
    current = current.typeAnnotation;
  }
  return current;
};

const isUnappliedReferenceTo = (type: ESTree.TSType, name: string): boolean => {
  const unwrapped = unwrapTransparentType(type);
  return (
    unwrapped.type === "TSTypeReference" &&
    typeReferenceName(unwrapped) === name &&
    (unwrapped.typeArguments === null ||
      unwrapped.typeArguments === undefined ||
      unwrapped.typeArguments.params.length === 0)
  );
};

const isNeverType = (type: ESTree.TSType): boolean =>
  unwrapTransparentType(type).type === "TSNeverKeyword";

const isEffectivelyEmptyMember = (member: ESTree.TSSignature): boolean =>
  member.type === "TSPropertySignature" &&
  member.optional === true &&
  member.typeAnnotation !== null &&
  member.typeAnnotation !== undefined &&
  isNeverType(member.typeAnnotation.typeAnnotation);

const isEffectivelyEmptyTypeLiteral = (type: ESTree.TSTypeLiteral): boolean =>
  type.members.length === 0 || type.members.every(isEffectivelyEmptyMember);

const isEffectivelyEmptyInterface = (
  declarations: readonly ESTree.TSInterfaceDeclaration[]
): boolean => {
  if (declarations.length !== 1) {
    return false;
  }
  const [type] = declarations;
  return (
    type !== undefined &&
    type.extends.length === 0 &&
    (type.body.body.length === 0 ||
      type.body.body.every(isEffectivelyEmptyMember))
  );
};

const resolvedSubstitutionArgument = (
  type: ESTree.TSType,
  base: TypeAliasEnvironment,
  resolving: ReadonlySet<string> = new Set()
): ESTree.TSType => {
  const unwrapped = unwrapTransparentType(type);
  if (unwrapped.type !== "TSTypeReference") {
    return type;
  }
  const name = typeReferenceName(unwrapped);
  if (name === null || resolving.has(name)) {
    return type;
  }
  const substitution = base.get(name);
  if (substitution === undefined) {
    return type;
  }
  const nextResolving = new Set([...resolving, name]);
  return resolvedSubstitutionArgument(substitution, base, nextResolving);
};

const aliasSubstitution = (
  alias: ESTree.TSTypeAliasDeclaration,
  type: ESTree.TSTypeReference,
  base: TypeAliasEnvironment
): TypeAliasEnvironment | null => {
  const parameters = alias.typeParameters?.params ?? [];
  const typeArguments = type.typeArguments?.params ?? [];
  const next = new Map(base);
  for (const [index, parameter] of parameters.entries()) {
    const argument = typeArguments[index] ?? parameter.default;
    if (argument === null || argument === undefined) {
      return null;
    }
    next.set(parameter.name.name, resolvedSubstitutionArgument(argument, next));
  }
  return next;
};

const unsafeReferenceValue = (
  unwrapped: ESTree.TSTypeReference,
  environment: TypeEnvironment,
  substitutions: TypeAliasEnvironment,
  resolvingAliases: ReadonlySet<string>
): UnsafeDictionary["unsafeValue"] | null => {
  const name = typeReferenceName(unwrapped);
  if (name === null) {
    return null;
  }
  if (
    TRANSPARENT_WRAPPERS.has(name) &&
    isBuiltIn(name, unwrapped, environment)
  ) {
    const wrapped = unwrapped.typeArguments?.params[0];
    return wrapped === undefined
      ? null
      : unsafeDirectValue(
          wrapped,
          environment,
          substitutions,
          resolvingAliases
        );
  }
  const substitution = substitutions.get(name);
  if (substitution !== undefined) {
    return isUnappliedReferenceTo(substitution, name)
      ? null
      : unsafeDirectValue(
          substitution,
          environment,
          substitutions,
          resolvingAliases
        );
  }
  const interfaceDeclarations = environment.interfaces.get(name);
  if (interfaceDeclarations !== undefined) {
    return isEffectivelyEmptyInterface(interfaceDeclarations)
      ? "empty-object"
      : null;
  }
  const alias = visibleTypeAlias(name, unwrapped, environment.typeAliases);
  if (alias === null || resolvingAliases.has(name)) {
    return null;
  }
  const nextSubstitutions = aliasSubstitution(alias, unwrapped, substitutions);
  if (nextSubstitutions === null) {
    return null;
  }
  const nextResolving = new Set([...resolvingAliases, name]);
  return unsafeDirectValue(
    alias.typeAnnotation,
    environment,
    nextSubstitutions,
    nextResolving
  );
};

const unsafeDirectValue = (
  type: ESTree.TSType,
  environment: TypeEnvironment,
  substitutions: TypeAliasEnvironment,
  resolvingAliases: ReadonlySet<string>
): UnsafeDictionary["unsafeValue"] | null => {
  const unwrapped = unwrapTransparentType(type);
  if (unwrapped.type === "TSUnknownKeyword") {
    return "unknown";
  }
  if (unwrapped.type === "TSAnyKeyword") {
    return "any";
  }
  if (unwrapped.type === "TSObjectKeyword") {
    return "object";
  }
  if (
    unwrapped.type === "TSTypeLiteral" &&
    isEffectivelyEmptyTypeLiteral(unwrapped)
  ) {
    return "empty-object";
  }
  if (unwrapped.type === "TSUnionType") {
    return unwrapped.types.some(
      (member) =>
        unsafeDirectValue(
          member,
          environment,
          substitutions,
          resolvingAliases
        ) !== null
    )
      ? "union"
      : null;
  }
  if (unwrapped.type === "TSIntersectionType") {
    const unsafeMembers = unwrapped.types.map((member) =>
      unsafeDirectValue(member, environment, substitutions, resolvingAliases)
    );
    if (unsafeMembers.includes("any")) {
      return "any";
    }
    return unsafeMembers.length > 0 &&
      unsafeMembers.every((member) => member !== null)
      ? (unsafeMembers[0] ?? null)
      : null;
  }
  if (unwrapped.type !== "TSTypeReference") {
    return null;
  }
  return unsafeReferenceValue(
    unwrapped,
    environment,
    substitutions,
    resolvingAliases
  );
};

const builtInDictionaryValueTypes = (
  name: string,
  unwrapped: ESTree.TSTypeReference,
  environment: TypeEnvironment,
  substitutions: TypeAliasEnvironment,
  resolvingAliases: ReadonlySet<string>
): readonly ResolvedType[] | null => {
  if (!isBuiltIn(name, unwrapped, environment)) {
    return null;
  }
  if (TRANSPARENT_WRAPPERS.has(name)) {
    const wrapped = unwrapped.typeArguments?.params[0];
    return wrapped === undefined
      ? []
      : dictionaryValueTypes(
          wrapped,
          environment,
          substitutions,
          resolvingAliases
        );
  }
  if (name === "Record") {
    const value = unwrapped.typeArguments?.params[1] ?? null;
    return value === null ? [] : [{ substitutions, type: value }];
  }
  if (name === "Pick" || name === "Omit") {
    const source = unwrapped.typeArguments?.params[0];
    return source === undefined
      ? []
      : dictionaryValueTypes(
          source,
          environment,
          substitutions,
          resolvingAliases
        );
  }
  return null;
};

const dictionaryValueTypes = (
  type: ESTree.TSType,
  environment: TypeEnvironment,
  substitutions: TypeAliasEnvironment,
  resolvingAliases: ReadonlySet<string>
): readonly ResolvedType[] => {
  const unwrapped = unwrapTransparentType(type);

  if (unwrapped.type === "TSTypeLiteral") {
    return unwrapped.members.flatMap((member): readonly ResolvedType[] =>
      member.type === "TSIndexSignature" && member.typeAnnotation !== null
        ? [{ substitutions, type: member.typeAnnotation.typeAnnotation }]
        : []
    );
  }

  if (unwrapped.type === "TSMappedType") {
    return unwrapped.typeAnnotation === null
      ? []
      : [{ substitutions, type: unwrapped.typeAnnotation }];
  }

  if (unwrapped.type !== "TSTypeReference") {
    return [];
  }
  const name = typeReferenceName(unwrapped);
  if (name === null) {
    return [];
  }

  const substitution = substitutions.get(name);
  if (substitution !== undefined) {
    return isUnappliedReferenceTo(substitution, name)
      ? []
      : dictionaryValueTypes(
          substitution,
          environment,
          substitutions,
          resolvingAliases
        );
  }

  const builtIn = builtInDictionaryValueTypes(
    name,
    unwrapped,
    environment,
    substitutions,
    resolvingAliases
  );
  if (builtIn !== null) {
    return builtIn;
  }

  const alias = visibleTypeAlias(name, unwrapped, environment.typeAliases);
  if (alias === null || resolvingAliases.has(name)) {
    return [];
  }
  const nextSubstitutions = aliasSubstitution(alias, unwrapped, substitutions);
  if (nextSubstitutions === null) {
    return [];
  }
  const nextResolving = new Set([...resolvingAliases, name]);
  return dictionaryValueTypes(
    alias.typeAnnotation,
    environment,
    nextSubstitutions,
    nextResolving
  );
};

export const classifyUnsafeDictionaryValue = (
  valueType: ESTree.TSType,
  environment: TypeEnvironment
): UnsafeDictionary | null => {
  const unsafeValue = unsafeDirectValue(
    valueType,
    environment,
    new Map(),
    new Set()
  );
  return unsafeValue === null
    ? null
    : { kind: "unsafe-dictionary", unsafeValue };
};

export const classifyUnsafeDictionary = (
  type: ESTree.TSType,
  environment: TypeEnvironment
): UnsafeDictionary | null => {
  for (const valueType of dictionaryValueTypes(
    type,
    environment,
    new Map(),
    new Set()
  )) {
    const unsafeValue = unsafeDirectValue(
      valueType.type,
      environment,
      valueType.substitutions,
      new Set()
    );
    if (unsafeValue !== null) {
      return { kind: "unsafe-dictionary", unsafeValue };
    }
  }
  return null;
};
