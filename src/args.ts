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
  CLOUDFLARE_ACCOUNT_ID       Cloudflare account ID
  CLOUDFLARE_EMAIL_API_TOKEN  Cloudflare token with Email Sending Edit permission
  EMAIL_FROM                  Sender, no-reply@unremarkable.design by default
  STRIPE_SECRET_KEY           Stripe sandbox key (rk_test_ or sk_test_)`;

const nextArgument = (args: string[], index: number, flag: string): string => {
  const value = args[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`${flag} requires a value.`);
  }
  return value;
};

type ValueOption = "name" | "preset" | "resumePath" | "templatePath";
type SwitchOption = "skipChecks" | "skipInstall" | "skipProvision" | "yes";

const VALUE_OPTIONS = new Map<string, ValueOption>([
  ["--name", "name"],
  ["--preset", "preset"],
  ["--resume", "resumePath"],
  ["--template-path", "templatePath"],
]);

const SWITCH_OPTIONS = new Map<string, SwitchOption>([
  ["--skip-checks", "skipChecks"],
  ["--skip-install", "skipInstall"],
  ["--skip-provision", "skipProvision"],
  ["--yes", "yes"],
  ["-y", "yes"],
]);

const INFORMATION_COMMANDS = new Map<string, CliCommand>([
  ["--help", { kind: "help" }],
  ["-h", { kind: "help" }],
  ["--version", { kind: "version" }],
  ["-v", { kind: "version" }],
]);

export const parseArgs = (args: string[]): CliCommand => {
  const values: Partial<Record<ValueOption, string>> = {};
  const switches = new Set<SwitchOption>();

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index] ?? "";
    const information = INFORMATION_COMMANDS.get(argument);
    if (information) {
      return information;
    }
    const valueOption = VALUE_OPTIONS.get(argument);
    const switchOption = SWITCH_OPTIONS.get(argument);
    if (valueOption) {
      values[valueOption] = nextArgument(args, index, argument);
      index += 1;
    } else if (switchOption) {
      switches.add(switchOption);
    } else {
      throw new Error(`Unknown option: ${argument}`);
    }
  }

  const { resumePath, ...createValues } = values;
  const yes = switches.has("yes");
  if (resumePath) {
    const generationSwitches = switches.size - (yes ? 1 : 0);
    if (Object.keys(createValues).length > 0 || generationSwitches > 0) {
      throw new Error("--resume cannot be combined with generation options.");
    }
    return { kind: "resume", path: resumePath, yes };
  }

  const skipInstall = switches.has("skipInstall");
  return {
    kind: "create",
    ...createValues,
    skipChecks: switches.has("skipChecks") || skipInstall,
    skipInstall,
    skipProvision: switches.has("skipProvision") || skipInstall,
    yes,
  };
};
