import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";

import type { Capability, Framework, ProjectRequest } from "../src/domain";
import { selectionId } from "../src/domain";
import {
  applyProjectNaming,
  assertDestinationAvailable,
  assertGeneratedProject,
  assertGitIdentity,
  assertOutsideParentWorkspace,
  checkoutTemplate,
  commitProject,
  composeProject,
  detectProjectSkillStack,
  isProjectPrepared,
  projectSkillCommands,
  resolveTemplatePath,
  runCommand,
  runSkillInstallations,
} from "../src/generate";
import { setupStatePath } from "../src/setup-files";

const templateCheckout = nodePath.resolve(
  import.meta.dir,
  "../../starter-boilerplate"
);
let outputRoot = "";

const exists = async (path: string): Promise<boolean> => {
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

const request = ({
  capability,
  electron,
  framework,
  marketing,
}: {
  capability: Capability;
  electron: boolean;
  framework: Framework;
  marketing: boolean;
}): ProjectRequest => ({
  displayName: 'Acme "Books"',
  selection: {
    capability,
    electron,
    framework,
    kind: "product",
    marketing,
  },
  slug: "acme-books",
});

beforeAll(async () => {
  outputRoot = await mkdtemp(
    nodePath.join(tmpdir(), "create-app-integration-")
  );
});

afterAll(async () => {
  await rm(outputRoot, { force: true, recursive: true });
});

const commandTexts = (stack: Parameters<typeof projectSkillCommands>[0]) =>
  projectSkillCommands(stack).map((command) => command.slice(1).join(" "));
const addSkill = (source: string, skill?: string): string =>
  `x --bun skills add ${source}${skill ? ` --skill ${skill}` : ""} --agent claude-code codex --yes`;

describe("template integration", () => {
  test("builds skill commands from the selected architecture", () => {
    const baseCommands = [
      addSkill("vercel/turborepo", "turborepo"),
      addSkill("haydenbleasel/ultracite"),
      addSkill("shadcn/ui", "shadcn"),
    ];
    const nextjsCommand = addSkill("vercel/next.js");
    const emptyStack = {
      cloudflareEmail: false,
      convex: false,
      nextjs: false,
      reactEmail: false,
      stripe: false,
      workos: false,
    };

    expect(commandTexts(emptyStack)).toEqual(baseCommands);
    expect(commandTexts({ ...emptyStack, nextjs: true })).toEqual([
      ...baseCommands,
      nextjsCommand,
    ]);
    expect(
      commandTexts({
        ...emptyStack,
        cloudflareEmail: true,
        convex: true,
        reactEmail: true,
        workos: true,
      })
    ).toEqual([
      ...baseCommands,
      addSkill("workos/skills"),
      addSkill("cloudflare/skills", "cloudflare-email-service"),
      addSkill("resend/resend-skills", "react-email"),
    ]);
    expect(
      commandTexts({
        cloudflareEmail: true,
        convex: true,
        nextjs: true,
        reactEmail: true,
        stripe: true,
        workos: true,
      })
    ).toEqual([
      ...baseCommands,
      nextjsCommand,
      addSkill("workos/skills"),
      addSkill("https://docs.stripe.com"),
      addSkill("cloudflare/skills", "cloudflare-email-service"),
      addSkill("resend/resend-skills", "react-email"),
    ]);
  });

  test("detects Convex from generated package dependencies", async () => {
    const destination = nodePath.join(outputRoot, "convex-stack");
    await mkdir(nodePath.join(destination, "apps/app"), { recursive: true });
    await writeFile(
      nodePath.join(destination, "package.json"),
      `${JSON.stringify({ devDependencies: { turbo: "^2.0.0" } })}\n`,
      "utf-8"
    );
    await writeFile(
      nodePath.join(destination, "apps/app/package.json"),
      `${JSON.stringify({ dependencies: { convex: "^1.0.0" } })}\n`,
      "utf-8"
    );

    expect(await detectProjectSkillStack(destination)).toEqual({
      cloudflareEmail: false,
      convex: true,
      nextjs: false,
      reactEmail: false,
      stripe: false,
      workos: false,
    });
  });

  test("detects Next.js in app and marketing workspaces", async () => {
    const nextDestinations = await Promise.all(
      ["app", "web"].map(async (workspace) => {
        const destination = nodePath.join(
          outputRoot,
          `next-${workspace}-stack`
        );
        await mkdir(nodePath.join(destination, "apps", workspace), {
          recursive: true,
        });
        await writeFile(
          nodePath.join(destination, "package.json"),
          `${JSON.stringify({ devDependencies: { turbo: "^2.0.0" } })}\n`,
          "utf-8"
        );
        await writeFile(
          nodePath.join(destination, `apps/${workspace}/package.json`),
          `${JSON.stringify({ dependencies: { next: "16.0.0" } })}\n`,
          "utf-8"
        );
        return destination;
      })
    );
    const nextDetections = await Promise.all(
      nextDestinations.map((destination) =>
        detectProjectSkillStack(destination)
      )
    );
    expect(nextDetections.every(({ nextjs }) => nextjs)).toBe(true);

    const tanstackDestination = nodePath.join(
      outputRoot,
      "tanstack-only-stack"
    );
    await mkdir(nodePath.join(tanstackDestination, "apps/app"), {
      recursive: true,
    });
    await writeFile(
      nodePath.join(tanstackDestination, "package.json"),
      `${JSON.stringify({ devDependencies: { turbo: "^2.0.0" } })}\n`,
      "utf-8"
    );
    await writeFile(
      nodePath.join(tanstackDestination, "apps/app/package.json"),
      `${JSON.stringify({ dependencies: { "@tanstack/react-start": "^1.0.0" } })}\n`,
      "utf-8"
    );

    expect(await detectProjectSkillStack(tanstackDestination)).toMatchObject({
      nextjs: false,
    });
  });

  test("preserves stdout and stderr when a command fails", async () => {
    let commandError: Error | undefined;
    try {
      await runCommand({
        command: [
          process.execPath,
          "-e",
          'console.log("compiler diagnostic"); console.error("runner summary"); process.exit(1)',
        ],
        cwd: outputRoot,
      });
    } catch (error) {
      if (!(error instanceof Error)) {
        throw error;
      }
      commandError = error;
    }

    expect(commandError?.message).toContain("compiler diagnostic");
    expect(commandError?.message).toContain("runner summary");
  });

  test("recognizes the local template checkout", async () => {
    expect(await resolveTemplatePath(templateCheckout)).toBe(templateCheckout);
  });

  test("checks out and composes from the template branch's latest commit", async () => {
    const checkout = await checkoutTemplate({
      branch: "main",
      repositoryUrl: templateCheckout,
    });
    const latest = execFileSync("git", ["rev-parse", "main"], {
      cwd: templateCheckout,
      encoding: "utf-8",
    }).trim();
    expect(checkout.source === "remote" && checkout.commit).toBe(latest);
    const destination = nodePath.join(outputRoot, "downloaded-next-plain");
    try {
      expect(await exists(nodePath.join(checkout.path, "node_modules"))).toBe(
        false
      );
      await composeProject({
        destination,
        request: request({
          capability: "plain",
          electron: false,
          framework: "next",
          marketing: false,
        }),
        templatePath: checkout.path,
      });
      expect(
        await exists(nodePath.join(destination, "apps/app/package.json"))
      ).toBe(true);
      const rootPackage = JSON.parse(
        await readFile(nodePath.join(destination, "package.json"), "utf-8")
      );
      expect(rootPackage.engines.node).toBe(">=26.0.0");
    } finally {
      await checkout.cleanup();
    }
    expect(await exists(checkout.path)).toBe(false);
  });

  test("the CLI selection IDs match the complete template matrix", async () => {
    const capabilities: Capability[] = ["plain", "convex", "auth", "stripe"];
    const frameworks: Framework[] = ["next", "tanstack"];
    const ids = new Set(["marketing-only"]);
    for (const framework of frameworks) {
      for (const capability of capabilities) {
        for (const marketing of [false, true]) {
          for (const electron of [false, true]) {
            ids.add(
              selectionId({
                capability,
                electron,
                framework,
                kind: "product",
                marketing,
              })
            );
          }
        }
      }
    }

    const templateIds = await runCommand({
      command: [
        process.execPath,
        nodePath.join(templateCheckout, ".starter/compose.ts"),
        "--list",
      ],
      cwd: templateCheckout,
    });
    expect([...ids].toSorted()).toEqual(templateIds.split("\n").toSorted());
    expect(ids.size).toBe(33);
  });

  test("composes and names a clean non-Electron project", async () => {
    const destination = nodePath.join(outputRoot, "next-plain-marketing");
    const projectRequest = request({
      capability: "plain",
      electron: false,
      framework: "next",
      marketing: true,
    });

    await assertDestinationAvailable(destination);
    await composeProject({
      destination,
      request: projectRequest,
      templatePath: templateCheckout,
    });
    await applyProjectNaming({
      destination,
      request: projectRequest,
    });

    const rootPackage = JSON.parse(
      await readFile(nodePath.join(destination, "package.json"), "utf-8")
    );
    const preset = JSON.parse(
      await readFile(
        nodePath.join(destination, ".starter/preset.json"),
        "utf-8"
      )
    );
    const config = await readFile(
      nodePath.join(destination, "packages/config/src/index.ts"),
      "utf-8"
    );
    expect(rootPackage.name).toBe("acme-books");
    expect(preset.project).toEqual({
      displayName: 'Acme "Books"',
      slug: "acme-books",
    });
    expect(config).toContain(`APP_NAME = 'Acme "Books"'`);
    expect(await exists(nodePath.join(destination, "apps/desktop"))).toBe(
      false
    );
    expect(
      await runCommand({
        command: ["git", "rev-list", "--all", "--count"],
        cwd: destination,
      })
    ).toBe("0");

    const exampleSkillPath = nodePath.join(
      destination,
      ".agents/skills/example/SKILL.md"
    );
    await mkdir(nodePath.join(destination, ".agents/skills/example"), {
      recursive: true,
    });
    await writeFile(exampleSkillPath, "# Example\n", "utf-8");
    await runCommand({
      command: ["git", "config", "user.name", "create-app test"],
      cwd: destination,
    });
    await runCommand({
      command: ["git", "config", "user.email", "create-app@example.com"],
      cwd: destination,
    });
    await runCommand({
      command: ["git", "symbolic-ref", "HEAD", "refs/heads/trunk"],
      cwd: destination,
    });

    expect(await commitProject(destination)).toBe("committed");
    expect(
      await runCommand({
        command: ["git", "branch", "--show-current"],
        cwd: destination,
      })
    ).toBe("main");
    expect(
      await runCommand({
        command: ["git", "log", "-1", "--format=%s"],
        cwd: destination,
      })
    ).toBe("init");
    expect(
      await runCommand({
        command: ["git", "rev-parse", "main"],
        cwd: destination,
      })
    ).toBe(
      await runCommand({
        command: ["git", "rev-parse", "production"],
        cwd: destination,
      })
    );
    expect(
      await runCommand({
        command: ["git", "status", "--porcelain"],
        cwd: destination,
      })
    ).toBe("");
    expect(
      await runCommand({
        command: ["git", "ls-files", ".agents/skills/example/SKILL.md"],
        cwd: destination,
      })
    ).toBe(".agents/skills/example/SKILL.md");
    expect(await commitProject(destination)).toBe("already-initialized");
  });

  test("preserves Electron and applies its product name", async () => {
    const destination = nodePath.join(outputRoot, "tanstack-auth-electron");
    const projectRequest = request({
      capability: "auth",
      electron: true,
      framework: "tanstack",
      marketing: false,
    });

    await composeProject({
      destination,
      request: projectRequest,
      templatePath: templateCheckout,
    });
    await applyProjectNaming({
      destination,
      request: projectRequest,
    });

    const desktopPackage = JSON.parse(
      await readFile(
        nodePath.join(destination, "apps/desktop/package.json"),
        "utf-8"
      )
    );
    const electronBuilder = await readFile(
      nodePath.join(destination, "apps/desktop/electron-builder.yml"),
      "utf-8"
    );
    expect(desktopPackage.author).toBe('Acme "Books"');
    expect(desktopPackage.productName).toBe('Acme "Books"');
    expect(electronBuilder).toContain("appId: com.acme-books.app");
    expect(electronBuilder).toContain('productName: "Acme \\"Books\\""');
    expect(await detectProjectSkillStack(destination)).toEqual({
      cloudflareEmail: true,
      convex: true,
      nextjs: false,
      reactEmail: true,
      stripe: false,
      workos: true,
    });
  });

  test("gives each Stripe app its own price lookup keys", async () => {
    const destination = nodePath.join(outputRoot, "stripe-lookup-keys");
    const projectRequest = request({
      capability: "stripe",
      electron: false,
      framework: "next",
      marketing: false,
    });
    await composeProject({
      destination,
      request: projectRequest,
      templatePath: templateCheckout,
    });
    await applyProjectNaming({ destination, request: projectRequest });

    const preset = JSON.parse(
      await readFile(
        nodePath.join(destination, ".starter/preset.json"),
        "utf-8"
      )
    );
    expect(
      preset.provisioning.stripe.prices.map(
        (price: { lookupKey: string }) => price.lookupKey
      )
    ).toEqual(["acme-books_pro_monthly", "acme-books_pro_yearly"]);
    const constants = await readFile(
      nodePath.join(
        destination,
        "packages/backend/convex/billing/constants.ts"
      ),
      "utf-8"
    );
    expect(constants).toContain('PRO_MONTHLY: "acme-books_pro_monthly"');
    expect(constants).toContain('PRO_YEARLY: "acme-books_pro_yearly"');
  });

  test("inserts replacement patterns in a project name literally", async () => {
    const destination = nodePath.join(outputRoot, "replacement-patterns");
    const displayName = "Cash $& Carry $1 $$ $` $'";
    const projectRequest = {
      ...request({
        capability: "plain",
        electron: true,
        framework: "next",
        marketing: false,
      }),
      displayName,
    };

    await composeProject({
      destination,
      request: projectRequest,
      templatePath: templateCheckout,
    });
    await applyProjectNaming({ destination, request: projectRequest });

    const contents = await Promise.all(
      [
        "AGENTS.md",
        "README.md",
        "apps/desktop/electron-builder.yml",
        "packages/config/src/index.ts",
      ].map((path) => readFile(nodePath.join(destination, path), "utf-8"))
    );
    for (const content of contents) {
      expect(content).toContain(displayName);
    }
  });

  test("continues past a skill that fails to install", async () => {
    const destination = nodePath.join(outputRoot, "skill-failures");
    await mkdir(destination, { recursive: true });
    const failing = [process.execPath, "-e", "process.exit(1)"];
    const missingOutput = [process.execPath, "-e", "process.exit(0)"];

    const failures = await runSkillInstallations(destination, [
      { command: failing, expectedPaths: [] },
      { command: missingOutput, expectedPaths: ["missing/SKILL.md"] },
      {
        command: [
          process.execPath,
          "-e",
          'await Bun.write("installed/SKILL.md", "")',
        ],
        expectedPaths: ["installed/SKILL.md"],
      },
    ]);

    expect(failures).toEqual([failing.join(" "), missingOutput.join(" ")]);
    expect(await exists(nodePath.join(destination, "installed/SKILL.md"))).toBe(
      true
    );
  });

  test("commits only Convex output after the first commit", async () => {
    const destination = nodePath.join(outputRoot, "regenerated-convex-files");
    const generatedFile = nodePath.join(
      destination,
      "packages/backend/convex/_generated/api.d.ts"
    );
    const git = (...args: string[]): Promise<string> =>
      runCommand({ command: ["git", ...args], cwd: destination });
    await mkdir(
      nodePath.join(destination, "packages/backend/convex/_generated"),
      {
        recursive: true,
      }
    );
    await git("init");
    await git("config", "user.name", "create-app test");
    await git("config", "user.email", "create-app@example.com");
    await writeFile(generatedFile, "// first\n", "utf-8");
    await writeFile(nodePath.join(destination, "notes.md"), "first\n", "utf-8");
    expect(await commitProject(destination)).toBe("committed");

    await writeFile(generatedFile, "// second\n", "utf-8");
    await writeFile(
      nodePath.join(destination, "notes.md"),
      "second\n",
      "utf-8"
    );
    await Promise.all(
      ["convex", "private-notes"].map(async (skill) => {
        await mkdir(nodePath.join(destination, ".agents/skills", skill), {
          recursive: true,
        });
        await writeFile(
          nodePath.join(destination, ".agents/skills", skill, "SKILL.md"),
          `# ${skill}\n`,
          "utf-8"
        );
      })
    );
    await writeFile(
      nodePath.join(destination, "AGENTS.md"),
      "# Agents\n",
      "utf-8"
    );
    expect(await commitProject(destination)).toBe("updated-generated-files");

    expect(await git("status", "--porcelain", "--untracked-files=all")).toBe(
      "M notes.md\n?? .agents/skills/private-notes/SKILL.md"
    );
    expect(await git("log", "-1", "--format=%s")).toBe(
      "chore: update Convex generated and AI files"
    );
    expect(await git("ls-files", ".agents/skills/convex/SKILL.md")).toBe(
      ".agents/skills/convex/SKILL.md"
    );
    expect(await git("log", "-1", "--format=%s", "production")).toBe("init");
    expect(await commitProject(destination)).toBe("already-initialized");
  });

  test("rejects a destination inside the nearest parent workspace", async () => {
    const root = nodePath.join(outputRoot, "parent-workspaces");
    const writePackage = async (directory: string, contents: string) => {
      await mkdir(nodePath.join(root, directory), { recursive: true });
      await writeFile(
        nodePath.join(root, directory, "package.json"),
        contents,
        "utf-8"
      );
    };
    const rejection = async (path: string): Promise<string | undefined> => {
      try {
        await assertOutsideParentWorkspace(nodePath.join(root, path));
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    };
    await writePackage(
      ".",
      JSON.stringify({
        workspaces: {
          packages: [
            "apps/*",
            "!apps/skip",
            "./deep/**",
            "other/",
            "plain/*",
            "broken/*",
            "near/*/*",
          ],
        },
      })
    );
    await writePackage("plain", JSON.stringify({ name: "plain" }));
    await writePackage("broken", "{");
    await writePackage("near", JSON.stringify({ workspaces: ["pkg/*"] }));

    expect(await rejection("apps/foo")).toContain(`at ${root},`);
    expect(await rejection("deep/a/b")).toContain(`at ${root},`);
    expect(await rejection("other")).toContain(`at ${root},`);
    expect(await rejection("plain/foo")).toContain(`at ${root},`);
    expect(await rejection("broken/foo")).toContain(`at ${root},`);
    expect(await rejection("near/pkg/foo")).toContain(
      `at ${nodePath.join(root, "near")},`
    );
    expect(await rejection("apps/skip")).toBeUndefined();
    expect(await rejection("unrelated/foo")).toBeUndefined();
    expect(await rejection("near/app/foo")).toBeUndefined();
  });

  test("reports a missing git identity with the commands that set it", async () => {
    const destination = nodePath.join(outputRoot, "git-identity");
    const git = (...args: string[]): Promise<string> =>
      runCommand({ command: ["git", ...args], cwd: destination });
    await mkdir(destination, { recursive: true });
    await git("init");
    await git("config", "user.useConfigOnly", "true");
    await git("config", "user.name", "");
    await git("config", "user.email", "");

    await expect(assertGitIdentity(destination)).rejects.toThrow(
      "git config --global user.name"
    );

    await git("config", "user.name", "create-app test");
    await git("config", "user.email", "create-app@example.com");
    expect(await assertGitIdentity(destination)).toBeUndefined();
  });

  test("tells a generated project from a path that is not one", async () => {
    const destination = nodePath.join(outputRoot, "resume-target");
    await expect(assertGeneratedProject(destination)).rejects.toThrow(
      `No generated project found at ${destination}.`
    );

    await composeProject({
      destination,
      request: request({
        capability: "plain",
        electron: false,
        framework: "next",
        marketing: false,
      }),
      templatePath: templateCheckout,
    });
    expect(await assertGeneratedProject(destination)).toBeUndefined();
  });

  test("treats a project as prepared after setup state or a commit exists", async () => {
    const destination = nodePath.join(outputRoot, "prepared-project");
    const projectRequest = request({
      capability: "plain",
      electron: false,
      framework: "next",
      marketing: false,
    });
    await composeProject({
      destination,
      request: projectRequest,
      templatePath: templateCheckout,
    });
    expect(await isProjectPrepared(destination)).toBe(false);

    const statePath = setupStatePath(destination);
    await writeFile(statePath, "{}\n", "utf-8");
    expect(await isProjectPrepared(destination)).toBe(true);
    await rm(statePath);

    await runCommand({
      command: ["git", "config", "user.name", "create-app test"],
      cwd: destination,
    });
    await runCommand({
      command: ["git", "config", "user.email", "create-app@example.com"],
      cwd: destination,
    });
    await commitProject(destination);
    expect(await isProjectPrepared(destination)).toBe(true);
  });
});
