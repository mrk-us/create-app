import { lstat, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { Glob, resolveSync, spawn } from "bun";
import type { ProjectRequest } from "./domain";
import { selectionId } from "./domain";
import { setupStatePath } from "./setup-files";

type JsonPrimitive = boolean | null | number | string;
type JsonValue = JsonObject | JsonPrimitive | JsonValue[];
interface JsonObject {
  [key: string]: JsonValue;
}

export interface GenerateProjectOptions {
  destination: string;
  request: ProjectRequest;
  runChecks: boolean;
  runInstall: boolean;
  templatePath: string;
}

export type TemplateCheckout = {
  cleanup: () => Promise<void>;
  path: string;
} & (
  | { source: "local" }
  // The template commit the project was generated from
  | { commit: string; source: "remote" }
);

export interface TemplateSource {
  // The branch whose latest commit is the template
  branch: string;
  repositoryUrl: string;
}

interface CommandOptions {
  command: string[];
  cwd: string;
}

interface SkillInstallation {
  command: string[];
  /** Directory to run in, relative to the project */
  cwd?: string;
  expectedPaths: string[];
}

export interface ProjectSkillStack {
  convex: boolean;
  nextjs: boolean;
  resend: boolean;
  stripe: boolean;
  tanstackIntent: boolean;
  workos: boolean;
}

export type CommitProjectResult =
  | "already-initialized"
  | "committed"
  | "updated-generated-files";

const APP_NAME_DECLARATION_PATTERN = /^export const APP_NAME = .*;$/m;
const APP_DESCRIPTION_DECLARATION_PATTERN =
  /^export const APP_DESCRIPTION = .*;$/m;
const BILLING_CONSTANTS_PATH = "packages/backend/convex/billing/constants.ts";
const STRIPE_LOOKUP_KEY_PATTERN = /"(pro_(?:monthly|yearly))"/g;
// README.md and AGENTS.md open with the starter's placeholder title.
const PROJECT_TITLE_PATTERN = /^# Starter monorepo$/m;
const ELECTRON_APP_ID_PATTERN = /^appId: com\.starter\.app$/m;
const ELECTRON_PRODUCT_NAME_PATTERN = /^productName: Starter$/m;
const WORKSPACE_PATTERN_EDGE_PATTERN = /^\.\/|\/$/g;
// Provider setup and the Convex AI files can change these after the first commit.
const CONVEX_OUTPUT_PATHSPECS = [
  "packages/backend/convex/_generated",
  ":(glob).agents/skills/convex*",
  ":(glob).agents/skills/convex*/**",
  ":(glob).claude/skills/convex*",
  ":(glob).claude/skills/convex*/**",
  "skills-lock.json",
  "AGENTS.md",
];
const PACKAGE_DEPENDENCY_SECTIONS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];
const PROJECT_PACKAGE_PATHS = [
  "package.json",
  join("apps", "app", "package.json"),
  join("apps", "web", "package.json"),
  join("packages", "backend", "package.json"),
  join("packages", "email", "package.json"),
];
// Projects are generated from the starter's latest commit on main, so a
// change to the starter reaches new projects without a CLI release
const DEFAULT_TEMPLATE_SOURCE = {
  branch: "main",
  repositoryUrl: "https://github.com/mrk-us/starter-boilerplate.git",
} satisfies TemplateSource;

const PACKAGE_ROOT = resolve(import.meta.dir, "..");
// The package exports map hides bin/, so locate it from package.json.
const oxfmtBinaryPath = (): string =>
  join(
    dirname(resolveSync("oxfmt/package.json", import.meta.dir)),
    "bin",
    "oxfmt"
  );
const oxfmtConfigPath = (): string => join(PACKAGE_ROOT, "oxfmt.format.mts");

const isJsonObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readJsonObject = async (path: string): Promise<JsonObject> => {
  const value: unknown = JSON.parse(await readFile(path, "utf8"));
  if (!isJsonObject(value)) {
    throw new Error(`Expected a JSON object in ${path}.`);
  }
  return value;
};

const writeJsonObject = async (
  path: string,
  value: JsonObject
): Promise<void> => {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
};

const pathExists = async (path: string): Promise<boolean> => {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
};

export const runCommand = async ({
  command,
  cwd,
}: CommandOptions): Promise<string> => {
  const subprocess = spawn(command, {
    cwd,
    stderr: "pipe",
    stdout: "pipe",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    subprocess.exited,
    new Response(subprocess.stdout).text(),
    new Response(subprocess.stderr).text(),
  ]);

  if (exitCode !== 0) {
    const commandOutput = [stdout.trim(), stderr.trim()]
      .filter((output) => output.length > 0)
      .join("\n");
    const detail = commandOutput || "No command output.";
    throw new Error(`${command.join(" ")} failed.\n${detail}`);
  }

  return stdout.trim();
};

// With no agent list, a HOME with no agent directory installs for every agent.
// Claude Code links to the .agents/skills copy that Codex reads directly.
const addSkillsCommand = (source: string, skill?: string): string[] => [
  process.execPath,
  "x",
  "--bun",
  "skills",
  "add",
  source,
  ...(skill ? ["--skill", skill] : []),
  "--agent",
  "claude-code",
  "codex",
  "--yes",
];

// The source also has a skill for adding Turborepo to a repository, which
// these projects already use.
const turborepoSkillInstallation = (): SkillInstallation => ({
  command: addSkillsCommand("vercel/turborepo", "turborepo"),
  expectedPaths: [join(".agents", "skills", "turborepo", "SKILL.md")],
});

// packages/ui is a shadcn/ui component library on Base UI in every project.
// The source also has a Radix-to-Base migration skill these projects don't need.
const shadcnSkillInstallation = (): SkillInstallation => ({
  command: addSkillsCommand("shadcn/ui", "shadcn"),
  expectedPaths: [join(".agents", "skills", "shadcn", "SKILL.md")],
});

const ultraciteSkillInstallation = (): SkillInstallation => ({
  command: addSkillsCommand("haydenbleasel/ultracite"),
  expectedPaths: [join(".agents", "skills", "ultracite", "SKILL.md")],
});

const nextjsSkillInstallation = (): SkillInstallation => ({
  command: addSkillsCommand("vercel/next.js"),
  expectedPaths: [
    join(".agents", "skills", "next-cache-components-adoption", "SKILL.md"),
    join(".agents", "skills", "next-cache-components-optimizer", "SKILL.md"),
    join(".agents", "skills", "next-dev-loop", "SKILL.md"),
    join(".agents", "skills", "next-partial-prefetching-adoption", "SKILL.md"),
  ],
});

const convexSkillInstallation = (): SkillInstallation => ({
  command: [
    process.execPath,
    "x",
    "--bun",
    "--no-install",
    "convex",
    "ai-files",
    "install",
  ],
  expectedPaths: [
    join("packages", "backend", "convex", "_generated", "ai", "guidelines.md"),
  ],
});

const workosSkillInstallation = (): SkillInstallation => ({
  command: addSkillsCommand("workos/skills"),
  expectedPaths: [join(".agents", "skills", "workos", "SKILL.md")],
});

const stripeSkillInstallation = (): SkillInstallation => ({
  command: addSkillsCommand("https://docs.stripe.com"),
  expectedPaths: [
    join(".agents", "skills", "stripe-best-practices", "SKILL.md"),
  ],
});

// TanStack ships its skills inside its packages and serves them through
// Intent. The app's package.json allows them, so install needs no terminal,
// and it runs in apps/app because Bun installs the TanStack packages there.
const tanstackIntentInstallation = (): SkillInstallation => ({
  command: [
    process.execPath,
    "x",
    "--bun",
    "--no-install",
    "intent",
    "install",
  ],
  cwd: join("apps", "app"),
  expectedPaths: [],
});

const resendSkillInstallation = (): SkillInstallation => ({
  command: addSkillsCommand("resend/resend-skills"),
  expectedPaths: [join(".agents", "skills", "resend", "SKILL.md")],
});

const projectSkillInstallations = (
  stack: ProjectSkillStack
): SkillInstallation[] => {
  const installations = [
    turborepoSkillInstallation(),
    ultraciteSkillInstallation(),
    shadcnSkillInstallation(),
  ];
  if (stack.nextjs) {
    installations.push(nextjsSkillInstallation());
  }
  if (stack.tanstackIntent) {
    installations.push(tanstackIntentInstallation());
  }
  if (stack.workos) {
    installations.push(workosSkillInstallation());
  }
  if (stack.stripe) {
    installations.push(stripeSkillInstallation());
  }
  if (stack.resend) {
    installations.push(resendSkillInstallation());
  }
  return installations;
};

export const projectSkillCommands = (stack: ProjectSkillStack): string[][] =>
  projectSkillInstallations(stack).map(({ command }) => command);

const dependencyNames = (packageJson: JsonObject): string[] =>
  PACKAGE_DEPENDENCY_SECTIONS.flatMap((section) => {
    const dependencies = packageJson[section];
    return isJsonObject(dependencies) ? Object.keys(dependencies) : [];
  });

export const detectProjectSkillStack = async (
  destination: string
): Promise<ProjectSkillStack> => {
  const packageJsons = await Promise.all(
    PROJECT_PACKAGE_PATHS.map(async (relativePath) => {
      const packagePath = join(destination, relativePath);
      return (await pathExists(packagePath))
        ? await readJsonObject(packagePath)
        : null;
    })
  );
  const packageNames = new Set<string>();
  for (const packageJson of packageJsons) {
    if (!packageJson) {
      continue;
    }
    for (const packageName of dependencyNames(packageJson)) {
      packageNames.add(packageName);
    }
  }

  return {
    convex: packageNames.has("convex"),
    nextjs: packageNames.has("next"),
    resend:
      packageNames.has("resend") ||
      packageNames.has("@convex-dev/resend") ||
      [...packageNames].some((name) => name.startsWith("@resend/")),
    stripe:
      packageNames.has("stripe") ||
      packageNames.has("@convex-dev/stripe") ||
      [...packageNames].some((name) => name.startsWith("@stripe/")),
    tanstackIntent: packageNames.has("@tanstack/intent"),
    workos: [...packageNames].some((name) => name.startsWith("@workos-inc/")),
  };
};

const runSkillInstallation = async (
  destination: string,
  installation: SkillInstallation
): Promise<void> => {
  await runCommand({
    command: installation.command,
    cwd: join(destination, installation.cwd ?? ""),
  });
  const missingPaths = (
    await Promise.all(
      installation.expectedPaths.map(async (expectedPath) => ({
        exists: await pathExists(join(destination, expectedPath)),
        expectedPath,
      }))
    )
  ).filter(({ exists }) => !exists);
  if (missingPaths.length > 0) {
    throw new Error(
      `${installation.command.join(" ")} did not install ${missingPaths
        .map(({ expectedPath }) => expectedPath)
        .join(", ")}.`
    );
  }
};

/** Skills are optional, so a failure is returned as a command to retry. */
export const runSkillInstallations = async (
  destination: string,
  installations: SkillInstallation[]
): Promise<string[]> => {
  const [installation, ...remainingInstallations] = installations;
  if (!installation) {
    return [];
  }

  const failures = await runSkillInstallation(destination, installation).then(
    () => [],
    () => [
      installation.cwd
        ? `cd ${installation.cwd} && ${installation.command.join(" ")}`
        : installation.command.join(" "),
    ]
  );
  return [
    ...failures,
    ...(await runSkillInstallations(destination, remainingInstallations)),
  ];
};

export const installProjectSkills = async (
  destination: string
): Promise<string[]> => {
  const stack = await detectProjectSkillStack(destination);
  return await runSkillInstallations(
    destination,
    projectSkillInstallations(stack)
  );
};

// Runs after provider setup, whose Convex pushes can leave the AI files out of
// date, so the committed project ends with the current ones.
export const installConvexAiFiles = (destination: string): Promise<string[]> =>
  runSkillInstallations(destination, [convexSkillInstallation()]);

export const assertGitIdentity = async (destination: string): Promise<void> => {
  try {
    await runCommand({
      command: ["git", "var", "GIT_AUTHOR_IDENT"],
      cwd: destination,
    });
    await runCommand({
      command: ["git", "var", "GIT_COMMITTER_IDENT"],
      cwd: destination,
    });
  } catch (error) {
    throw new Error(
      'Git needs your name and email to create the initial commit. Set them with:\ngit config --global user.name "Your Name"\ngit config --global user.email "you@example.com"',
      { cause: error }
    );
  }
};

const countCommits = (destination: string): Promise<string> =>
  runCommand({
    command: ["git", "rev-list", "--all", "--count"],
    cwd: destination,
  });

/**
 * Installs, checks, and skills finish before provider setup writes its state,
 * and the first commit comes after all of them.
 */
export const isProjectPrepared = async (
  destination: string
): Promise<boolean> =>
  (await pathExists(setupStatePath(destination))) ||
  (await countCommits(destination)) !== "0";

const commitConvexOutput = async (
  destination: string
): Promise<CommitProjectResult> => {
  const [tracked, untracked] = await Promise.all([
    runCommand({
      command: [
        "git",
        "diff",
        "HEAD",
        "--name-only",
        "--no-renames",
        "-z",
        "--",
        ...CONVEX_OUTPUT_PATHSPECS,
      ],
      cwd: destination,
    }),
    runCommand({
      command: [
        "git",
        "ls-files",
        "--others",
        "--exclude-standard",
        "-z",
        "--",
        ...CONVEX_OUTPUT_PATHSPECS,
      ],
      cwd: destination,
    }),
  ]);
  // Only the files Convex writes, so other work in the project stays uncommitted.
  const paths = `${tracked}\0${untracked}`.split("\0").filter(Boolean);
  if (paths.length === 0) {
    return "already-initialized";
  }

  await runCommand({
    command: ["git", "add", "--all", "--", ...paths],
    cwd: destination,
  });
  await runCommand({
    command: [
      "git",
      "commit",
      "--no-verify",
      "--message",
      "chore: update Convex generated and AI files",
      "--",
      ...paths,
    ],
    cwd: destination,
  });
  return "updated-generated-files";
};

export const commitProject = async (
  destination: string
): Promise<CommitProjectResult> => {
  if ((await countCommits(destination)) !== "0") {
    return await commitConvexOutput(destination);
  }

  const status = await runCommand({
    command: ["git", "status", "--porcelain"],
    cwd: destination,
  });
  if (status.length === 0) {
    throw new Error("The generated repository has no files to commit.");
  }

  await runCommand({
    command: ["git", "symbolic-ref", "HEAD", "refs/heads/main"],
    cwd: destination,
  });
  await runCommand({ command: ["git", "add", "--all"], cwd: destination });
  await runCommand({
    command: ["git", "commit", "--no-verify", "--message", "init"],
    cwd: destination,
  });
  await runCommand({
    command: ["git", "branch", "production", "main"],
    cwd: destination,
  });
  return "committed";
};

const validateTemplatePath = async (templatePath: string): Promise<string> => {
  const requiredPaths = [
    ".starter/compose.ts",
    ".starter/manifest.json",
    "package.json",
  ];
  const pathResults = await Promise.all(
    requiredPaths.map(async (requiredPath) => ({
      exists: await pathExists(join(templatePath, requiredPath)),
      requiredPath,
    }))
  );
  const missingPath = pathResults.find((result) => !result.exists);
  if (missingPath) {
    throw new Error(
      `Template checkout is missing ${missingPath.requiredPath}: ${templatePath}`
    );
  }

  await runCommand({
    command: ["git", "rev-parse", "--is-inside-work-tree"],
    cwd: templatePath,
  });
  return templatePath;
};

export const resolveTemplatePath = async (
  explicitPath?: string
): Promise<string> => {
  const configuredPath = explicitPath ?? process.env.CREATE_APP_TEMPLATE_PATH;
  if (!configuredPath) {
    throw new Error("No local template checkout configured.");
  }
  return await validateTemplatePath(resolve(configuredPath));
};

export const checkoutTemplate = async (
  source: TemplateSource = DEFAULT_TEMPLATE_SOURCE
): Promise<TemplateCheckout> => {
  const templatePath = await mkdtemp(join(tmpdir(), "create-app-template-"));
  try {
    await runCommand({
      command: ["git", "init", "--quiet"],
      cwd: templatePath,
    });
    await runCommand({
      command: ["git", "remote", "add", "origin", source.repositoryUrl],
      cwd: templatePath,
    });
    await runCommand({
      command: ["git", "fetch", "--depth=1", "origin", source.branch],
      cwd: templatePath,
    });
    await runCommand({
      command: ["git", "checkout", "--detach", "--quiet", "FETCH_HEAD"],
      cwd: templatePath,
    });
    const commit = await runCommand({
      command: ["git", "rev-parse", "HEAD"],
      cwd: templatePath,
    });
    await validateTemplatePath(templatePath);
    return {
      cleanup: async () =>
        await rm(templatePath, { force: true, recursive: true }),
      commit,
      path: templatePath,
      source: "remote",
    };
  } catch (error) {
    await rm(templatePath, { force: true, recursive: true });
    const detail = error instanceof Error ? error.message : "Unknown error.";
    throw new Error(
      `Unable to download the template from ${source.branch}.\n${detail}`,
      { cause: error }
    );
  }
};

export const resolveTemplate = async (
  explicitPath?: string
): Promise<TemplateCheckout> => {
  const configuredPath = explicitPath ?? process.env.CREATE_APP_TEMPLATE_PATH;
  if (!configuredPath) {
    return await checkoutTemplate();
  }
  return {
    cleanup: () => Promise.resolve(),
    path: await validateTemplatePath(resolve(configuredPath)),
    source: "local",
  };
};

export const assertDestinationAvailable = async (
  destination: string
): Promise<void> => {
  if (await pathExists(destination)) {
    throw new Error(`Destination already exists: ${destination}`);
  }
};

export const assertGeneratedProject = async (
  destination: string
): Promise<void> => {
  if (!(await pathExists(join(destination, ".starter/preset.json")))) {
    throw new Error(
      `No generated project found at ${destination}. Check the path and try again.`
    );
  }
};

const readWorkspacePatterns = async (
  directory: string
): Promise<string[] | null> => {
  try {
    const { workspaces } = await readJsonObject(
      join(directory, "package.json")
    );
    const patterns = isJsonObject(workspaces)
      ? workspaces.packages
      : workspaces;
    return Array.isArray(patterns)
      ? patterns
          .filter((pattern) => typeof pattern === "string")
          .map((pattern) => pattern.replace(WORKSPACE_PATTERN_EDGE_PATTERN, ""))
      : null;
  } catch {
    return null;
  }
};

const workspaceCovers = (patterns: string[], path: string): boolean => {
  const matches = (pattern: string): boolean => new Glob(pattern).match(path);
  return (
    patterns.some((pattern) => !pattern.startsWith("!") && matches(pattern)) &&
    !patterns.some(
      (pattern) => pattern.startsWith("!") && matches(pattern.slice(1))
    )
  );
};

// Bun only considers the nearest ancestor that declares workspaces.
export const assertOutsideParentWorkspace = async (
  destination: string,
  directory = dirname(destination)
): Promise<void> => {
  const patterns = await readWorkspacePatterns(directory);
  if (patterns) {
    if (workspaceCovers(patterns, relative(directory, destination))) {
      throw new Error(
        `${destination} is inside the Bun workspace at ${directory}, so bun install would fail. Run create-app outside that workspace, or remove the matching entry from "workspaces" in its package.json.`
      );
    }
    return;
  }

  const parent = dirname(directory);
  if (parent !== directory) {
    await assertOutsideParentWorkspace(destination, parent);
  }
};

export const composeProject = async ({
  destination,
  request,
  templatePath,
}: Pick<
  GenerateProjectOptions,
  "destination" | "request" | "templatePath"
>): Promise<void> => {
  await runCommand({
    command: [
      process.execPath,
      join(templatePath, ".starter/compose.ts"),
      "--id",
      selectionId(request.selection),
      "--out",
      destination,
      "--oxfmt-bin",
      oxfmtBinaryPath(),
      "--oxfmt-config",
      oxfmtConfigPath(),
    ],
    cwd: templatePath,
  });
};

const replaceRequired = ({
  contents,
  label,
  pattern,
  replacement,
}: {
  contents: string;
  label: string;
  pattern: RegExp;
  replacement: string;
}): string => {
  if (!pattern.test(contents)) {
    throw new Error(`Unable to find ${label} while applying project name.`);
  }
  return contents.replace(pattern, () => replacement);
};

// Stripe lookup keys are unique per account, so an app with other pricing would
// collide with an earlier app on that account unless each app has its own keys.
const namespaceStripeLookupKeys = async (
  path: string,
  slug: string
): Promise<void> => {
  const contents = await readFile(path, "utf8");
  if (contents.match(STRIPE_LOOKUP_KEY_PATTERN)?.length !== 2) {
    throw new Error(`Unable to find the Stripe lookup keys in ${path}.`);
  }
  await writeFile(
    path,
    contents.replace(STRIPE_LOOKUP_KEY_PATTERN, `"${slug}_$1"`),
    "utf8"
  );
};

export const applyProjectNaming = async ({
  destination,
  request,
}: Pick<GenerateProjectOptions, "destination" | "request">): Promise<void> => {
  const rootPackagePath = join(destination, "package.json");
  const rootPackage = await readJsonObject(rootPackagePath);
  rootPackage.name = request.slug;
  await writeJsonObject(rootPackagePath, rootPackage);

  const presetPath = join(destination, ".starter/preset.json");
  const preset = await readJsonObject(presetPath);
  preset.project = {
    displayName: request.displayName,
    slug: request.slug,
  };
  await writeJsonObject(presetPath, preset);

  const configPath = join(destination, "packages/config/src/index.ts");
  let config = await readFile(configPath, "utf8");
  config = replaceRequired({
    contents: config,
    label: "APP_NAME declaration",
    pattern: APP_NAME_DECLARATION_PATTERN,
    replacement: `export const APP_NAME = ${JSON.stringify(request.displayName)};`,
  });
  config = replaceRequired({
    contents: config,
    label: "APP_DESCRIPTION declaration",
    pattern: APP_DESCRIPTION_DECLARATION_PATTERN,
    replacement: `export const APP_DESCRIPTION = ${JSON.stringify(`${request.displayName} application.`)};`,
  });
  await writeFile(configPath, config, "utf8");

  await Promise.all(
    ["README.md", "AGENTS.md"].map(async (file) => {
      const path = join(destination, file);
      const contents = await readFile(path, "utf8");
      await writeFile(
        path,
        replaceRequired({
          contents,
          label: `${file} title`,
          pattern: PROJECT_TITLE_PATTERN,
          replacement: `# ${request.displayName}`,
        }),
        "utf8"
      );
    })
  );

  const desktopPackagePath = join(destination, "apps/desktop/package.json");
  const formattedPaths = [
    ".starter/preset.json",
    "package.json",
    "packages/config/src/index.ts",
  ];
  if (await pathExists(desktopPackagePath)) {
    const desktopPackage = await readJsonObject(desktopPackagePath);
    desktopPackage.author = request.displayName;
    desktopPackage.productName = request.displayName;
    await writeJsonObject(desktopPackagePath, desktopPackage);

    const electronBuilderPath = join(
      destination,
      "apps/desktop/electron-builder.yml"
    );
    const electronBuilder = await readFile(electronBuilderPath, "utf8");
    const electronBuilderWithAppId = replaceRequired({
      contents: electronBuilder,
      label: "Electron app ID",
      pattern: ELECTRON_APP_ID_PATTERN,
      // The Windows installer derives its GUID from this ID, so two apps that
      // share it install over each other
      replacement: `appId: com.${request.slug}.app`,
    });
    await writeFile(
      electronBuilderPath,
      replaceRequired({
        contents: electronBuilderWithAppId,
        label: "Electron product name",
        pattern: ELECTRON_PRODUCT_NAME_PATTERN,
        replacement: `productName: ${JSON.stringify(request.displayName)}`,
      }),
      "utf8"
    );
    formattedPaths.push("apps/desktop/package.json");
  }

  const billingConstantsPath = join(destination, BILLING_CONSTANTS_PATH);
  if (await pathExists(billingConstantsPath)) {
    await namespaceStripeLookupKeys(billingConstantsPath, request.slug);
    await namespaceStripeLookupKeys(presetPath, request.slug);
    formattedPaths.push(BILLING_CONSTANTS_PATH);
  }

  await runCommand({
    command: [
      oxfmtBinaryPath(),
      "--write",
      "--config",
      oxfmtConfigPath(),
      ...formattedPaths,
    ],
    cwd: destination,
  });
};

export const installProject = async (destination: string): Promise<void> => {
  await runCommand({
    command: [process.execPath, "install"],
    cwd: destination,
  });
};

export const checkProject = async (destination: string): Promise<void> => {
  await runCommand({
    command: [process.execPath, "run", "check"],
    cwd: destination,
  });
};

export const typecheckProject = async (destination: string): Promise<void> => {
  await runCommand({
    command: [process.execPath, "run", "typecheck"],
    cwd: destination,
  });
};
