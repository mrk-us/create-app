import { PRESET_FORMAT } from "./domain";

export type CliCommand =
  | {
      kind: "create";
      name?: string;
      preset?: string;
      skipChecks: boolean;
      skipInstall: boolean;
      skipProvision: boolean;
      templatePath?: string;
      yes: boolean;
    }
  | { kind: "resume"; path: string; yes: boolean }
  | { kind: "help" }
  | { kind: "version" };

export const HELP_TEXT = `Usage: create-app [options]

Options:
  --name <name>           Project name, such as "Acme Books"
  --preset <id>           Stack, as ${PRESET_FORMAT}
  --yes                   Create the listed development resources without asking
  --template-path <path>  Use a local starter-boilerplate checkout
  --skip-install          Skip installs, checks, provider setup, and init commit
  --skip-checks           Install dependencies without running static checks
  --skip-provision        Generate provider files without creating resources
  --resume <path>         Finish setting up a generated project
  --help                  Show this help
  --version               Show the CLI version

Environment, read instead of prompting:
  CONVEX_TEAM                 Convex team slug, when the account has several
  CREATE_APP_RESEND_API_KEY   Resend full-access API key
  RESEND_FROM_EMAIL           Resend sender, such as onboarding@resend.dev
  CREATE_APP_STRIPE_API_KEY   Stripe sandbox key (rk_test_ or sk_test_)`;

const nextArgument = (args: string[], index: number, flag: string): string => {
  const value = args[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`${flag} requires a value.`);
  }
  return value;
};

export const parseArgs = (args: string[]): CliCommand => {
  let templatePath: string | undefined;
  let skipInstall = false;
  let skipChecks = false;
  let skipProvision = false;
  let resumePath: string | undefined;
  let name: string | undefined;
  let preset: string | undefined;
  let yes = false;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    switch (argument) {
      case "--help":
      case "-h":
        return { kind: "help" };
      case "--version":
      case "-v":
        return { kind: "version" };
      case "--name":
        name = nextArgument(args, index, argument);
        index += 1;
        break;
      case "--preset":
        preset = nextArgument(args, index, argument);
        index += 1;
        break;
      case "--yes":
      case "-y":
        yes = true;
        break;
      case "--template-path":
        templatePath = nextArgument(args, index, argument);
        index += 1;
        break;
      case "--skip-install":
        skipInstall = true;
        break;
      case "--skip-checks":
        skipChecks = true;
        break;
      case "--skip-provision":
        skipProvision = true;
        break;
      case "--resume":
        resumePath = nextArgument(args, index, argument);
        index += 1;
        break;
      default:
        throw new Error(`Unknown option: ${argument ?? ""}`);
    }
  }

  if (resumePath) {
    if (
      templatePath ||
      skipInstall ||
      skipChecks ||
      skipProvision ||
      name ||
      preset
    ) {
      throw new Error("--resume cannot be combined with generation options.");
    }
    return { kind: "resume", path: resumePath, yes };
  }

  const command = {
    kind: "create",
    skipChecks: skipChecks || skipInstall,
    skipInstall,
    skipProvision: skipProvision || skipInstall,
    ...(name ? { name } : {}),
    ...(preset ? { preset } : {}),
    ...(templatePath ? { templatePath } : {}),
    yes,
  } satisfies CliCommand;
  return command;
};
