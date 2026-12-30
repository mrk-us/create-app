#!/usr/bin/env bun

import nodePath from "node:path";

import { cancel, intro, log, note, outro, spinner } from "@clack/prompts";

import packageJson from "../package.json" with { type: "json" };
import { HELP_TEXT, parseArgs } from "./args";
import { clackPrompts, PromptCancelledError } from "./clack-prompts";
import {
  collectProjectRequest,
  requiredProviders,
  selectionId,
} from "./domain";
import type { CommitProjectResult } from "./generate";
import {
  applyProjectNaming,
  assertDestinationAvailable,
  assertGeneratedProject,
  assertGitIdentity,
  assertOutsideParentWorkspace,
  checkProject,
  commitProject,
  composeProject,
  detectProjectSkillStack,
  installConvexAiFiles,
  installProject,
  installProjectSkills,
  isProjectPrepared,
  removeSetupFiles,
  resolveTemplate,
  typecheckProject,
} from "./generate";
import { runPreflight } from "./preflight";
import { clackProviderPrompts } from "./provider-prompts";
import type { ProviderEnvironment } from "./provision";
import { provisionProject, takeProviderEnvironment } from "./provision";
import type { SetupState } from "./setup-files";

const writeLine = (value: string): void => {
  process.stdout.write(`${value}\n`);
};

interface TaskDefinition {
  enabled?: boolean;
  run: () => Promise<string>;
  title: string;
}

const runTasks = async (definitions: TaskDefinition[]): Promise<void> => {
  const [definition, ...remainingDefinitions] = definitions;
  if (!definition) {
    return;
  }

  if (definition.enabled !== false) {
    const taskSpinner = spinner();
    taskSpinner.start(definition.title);
    try {
      taskSpinner.stop(await definition.run());
    } catch (error) {
      taskSpinner.error(`${definition.title} failed`);
      throw error;
    }
  }

  await runTasks(remainingDefinitions);
};

const resumeCommand = (destination: string): string =>
  `bunx @mrk-us/create-app --resume ${destination}`;

const withResumeHint = async <Result>(
  destination: string,
  work: () => Promise<Result>
): Promise<Result> => {
  try {
    return await work();
  } catch (error) {
    const hint = `Resume with: ${resumeCommand(destination)}`;
    if (error instanceof PromptCancelledError) {
      cancel(`${error.message}\n${hint}`);
      throw error;
    }
    const message =
      error instanceof Error ? error.message : "Project setup failed.";
    throw new Error(`${message}\n${hint}`, { cause: error });
  }
};

const runProviderSetup = (
  destination: string,
  assumeYes: boolean,
  environment: ProviderEnvironment
): Promise<SetupState | null> =>
  provisionProject({
    assumeYes,
    destination,
    environment,
    prompts: clackProviderPrompts,
    report: (message) => log.step(message),
  });

const installTask = (destination: string, enabled = true): TaskDefinition => ({
  enabled,
  run: async () => {
    await installProject(destination);
    return "Installed dependencies";
  },
  title: "Installing dependencies",
});

const warnSkillFailures = (failures: string[]): void => {
  if (failures.length > 0) {
    log.warn(
      `Setup continues without them. To try again, run these from the project directory:\n${failures.join("\n")}`
    );
  }
};

const prepareProject = async (
  destination: string,
  { checks, install }: { checks: boolean; install: boolean }
): Promise<void> => {
  let skillFailures: string[] = [];
  await runTasks([
    installTask(destination, install),
    {
      enabled: checks,
      run: async () => {
        await checkProject(destination);
        return "Passed Ultracite";
      },
      title: "Checking code",
    },
    {
      enabled: checks,
      run: async () => {
        await typecheckProject(destination);
        return "Passed typechecking";
      },
      title: "Typechecking workspaces",
    },
    {
      enabled: install,
      run: async () => {
        skillFailures = await installProjectSkills(destination);
        return skillFailures.length > 0
          ? "Some project skills were not installed"
          : "Installed project skills";
      },
      title: "Installing project skills",
    },
  ]);
  warnSkillFailures(skillFailures);
};

const COMMIT_RESULTS: Record<CommitProjectResult, string> = {
  "already-initialized": "Initial commit already exists",
  committed: "Committed init",
  "updated-generated-files": "Committed updated Convex generated and AI files",
};

// The Convex AI files install after provider setup, then everything commits.
const finishProject = async (
  destination: string,
  { complete, enabled }: { complete: boolean; enabled: boolean }
): Promise<void> => {
  const { convex } = await detectProjectSkillStack(destination);
  let aiFileFailures: string[] = [];
  await runTasks([
    {
      enabled: enabled && convex,
      run: async () => {
        aiFileFailures = await installConvexAiFiles(destination);
        return aiFileFailures.length > 0
          ? "Convex AI files were not installed"
          : "Installed Convex AI files";
      },
      title: "Installing Convex AI files",
    },
    {
      enabled,
      run: async () => COMMIT_RESULTS[await commitProject(destination)],
      title: "Creating initial commit",
    },
  ]);
  if (enabled && complete) {
    await removeSetupFiles(destination);
  }
  warnSkillFailures(aiFileFailures);
};

const printProviderNotes = (state: SetupState | null): void => {
  if (state?.completedStages.includes("workos.webhook")) {
    note(
      "The app sends the verification and password reset emails from its webhook. In the WorkOS Dashboard, go to Emails > Configuration, select Manage, and turn off the default email verification and password reset emails. If they stay on, users get two emails for each event.\n\nhttps://workos.com/docs/authkit/custom-emails",
      "Turn off the WorkOS default emails"
    );
  }
  if (state?.providers?.workos) {
    note(
      "WorkOS Actions are not configured. Setup generated a private placeholder so development can start. If you enable Actions later, replace WORKOS_ACTION_SECRET in packages/backend/.env.local and the Convex deployment with the Action signing secret from WorkOS.\n\nhttps://workos.com/docs/authkit/actions",
      "Optional WorkOS Actions"
    );
  }
  const stripe = state?.providers?.stripe;
  if (stripe?.claimUrl && !stripe.claimed) {
    note(
      `${stripe.claimUrl}\n\nbunx @stripe/cli@1.50.5 sandbox claim --project-name ${stripe.profileName}`,
      "Claim the Stripe sandbox"
    );
  }
  const sender = state?.providers?.email?.from;
  if (sender) {
    note(
      `The app sends email from ${sender}. Cloudflare delivers it only once Email Sending is enabled for that domain. To use another sender, set EMAIL_FROM in packages/backend/.env.local and on the Convex deployment.\n\nhttps://developers.cloudflare.com/email-service/get-started/send-emails/`,
      "Cloudflare Email Sending"
    );
  }
};

const selectionSummary = (
  request: Awaited<ReturnType<typeof collectProjectRequest>>
): string => {
  const { selection } = request;
  if (selection.kind === "marketing-only") {
    return `Project: ${request.displayName}\nApps: Marketing site`;
  }

  const framework =
    selection.framework === "next" ? "Next.js" : "TanStack Start";
  const capabilities = [
    selection.capability === "plain" ? null : "Convex",
    selection.capability === "auth" || selection.capability === "stripe"
      ? "WorkOS and Cloudflare Email Service"
      : null,
    selection.capability === "stripe" ? "Stripe" : null,
    selection.electron ? "Electron" : null,
  ].filter((value): value is string => value !== null);
  const apps = ["App", selection.marketing ? "Marketing site" : null].filter(
    (value): value is string => value !== null
  );
  return [
    `Project: ${request.displayName}`,
    `Apps: ${apps.join(", ")}`,
    `Framework: ${framework}`,
    `Capabilities: ${capabilities.join(", ") || "None"}`,
  ].join("\n");
};

const run = async (): Promise<void> => {
  const command = parseArgs(process.argv.slice(2));
  if (command.kind === "help") {
    writeLine(HELP_TEXT);
    return;
  }
  if (command.kind === "version") {
    writeLine(packageJson.version);
    return;
  }

  const providerEnvironment = takeProviderEnvironment();
  await runPreflight();
  if (command.kind === "resume") {
    const destination = nodePath.resolve(command.path);
    intro("create-app provider setup");
    await assertGeneratedProject(destination);
    const state = await withResumeHint(destination, async () => {
      await assertGitIdentity(destination);
      // The dependencies can be gone even when setup already started.
      await ((await isProjectPrepared(destination))
        ? runTasks([installTask(destination)])
        : prepareProject(destination, { checks: true, install: true }));
      const providerState = await runProviderSetup(
        destination,
        command.yes,
        providerEnvironment
      );
      await finishProject(destination, { complete: true, enabled: true });
      return providerState;
    });
    printProviderNotes(state);
    note(`cd ${destination}\nbun run dev`, "Next steps");
    outro(
      state
        ? `Provider setup complete for ${state.project.displayName}`
        : `${destination} has no provider setup to resume.`
    );
    return;
  }

  intro("create-app");

  const request = await collectProjectRequest(clackPrompts, command);
  const destination = nodePath.resolve(process.cwd(), request.slug);
  await assertDestinationAvailable(destination);
  await assertOutsideParentWorkspace(destination);
  note(selectionSummary(request), "Project configuration");

  const templateSpinner = spinner();
  templateSpinner.start("Loading template");
  const template = await resolveTemplate(command.templatePath).catch(
    (error) => {
      templateSpinner.error("Loading template failed");
      throw error;
    }
  );
  templateSpinner.stop(
    template.source === "remote"
      ? `Downloaded template ${template.commit.slice(0, 7)}`
      : "Using local template"
  );

  try {
    await runTasks([
      {
        run: async () => {
          await composeProject({
            destination,
            request,
            templatePath: template.path,
          });
          return `Composed ${selectionId(request.selection)}`;
        },
        title: "Creating project files",
      },
      {
        run: async () => {
          await applyProjectNaming({ destination, request });
          return `Named ${request.displayName}`;
        },
        title: "Applying project name",
      },
    ]);
  } finally {
    await template.cleanup();
  }

  const providers = requiredProviders(request.selection);
  const needsResume =
    command.skipInstall || (providers.length > 0 && command.skipProvision);
  await withResumeHint(destination, async () => {
    if (!command.skipInstall) {
      await assertGitIdentity(destination);
    }
    await prepareProject(destination, {
      checks: !command.skipChecks,
      install: !command.skipInstall,
    });

    if (providers.length > 0 && command.skipProvision) {
      note(
        `Provider setup was skipped. Resume it with:\n\n${resumeCommand(destination)}`,
        "Provider setup skipped"
      );
    } else if (providers.length > 0) {
      printProviderNotes(
        await runProviderSetup(destination, command.yes, providerEnvironment)
      );
    }

    await finishProject(destination, {
      complete: !needsResume,
      enabled: !command.skipInstall,
    });
  });

  note(
    [
      ...(needsResume ? [resumeCommand(destination)] : []),
      `cd ${request.slug}`,
      "bun run dev",
    ].join("\n"),
    "Next steps"
  );
  outro(`Created ${request.displayName}`);
};

try {
  await run();
} catch (error) {
  if (error instanceof PromptCancelledError) {
    process.exitCode = 0;
  } else {
    log.error(
      error instanceof Error ? error.message : "Unable to create project."
    );
    process.exitCode = 1;
  }
}
