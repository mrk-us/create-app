import type { CANCEL_SYMBOL } from "@clack/prompts";
import {
  cancel,
  confirm,
  isCancel,
  multiselect,
  select,
  text,
} from "@clack/prompts";

import type { AppChoice, Framework, PromptClient } from "./domain";
import { validateProjectName } from "./domain";

export class PromptCancelledError extends Error {
  constructor() {
    super("Setup cancelled.");
    this.name = "PromptCancelledError";
  }
}

const unwrapPrompt = <Value>(value: Value | typeof CANCEL_SYMBOL): Value => {
  if (isCancel(value)) {
    cancel("Setup cancelled.");
    throw new PromptCancelledError();
  }
  return value;
};

// A prompt waits forever when stdin cannot answer it. Runs that ask nothing, such
// as a finished resume, still work without a terminal.
// Each value names what answers that prompt when no terminal can.
export const requireTerminal = <Prompts extends object>(
  prompts: Prompts,
  alternatives: Partial<Record<keyof Prompts, string>>
): Prompts =>
  new Proxy(prompts, {
    get: (target, property, receiver) => {
      if (!process.stdin.isTTY) {
        const alternative: unknown = Reflect.get(alternatives, property);
        throw new Error(
          `create-app needs to ask a question, but no interactive terminal is available. ${typeof alternative === "string" ? `Pass ${alternative}, or run it in a terminal.` : "Run it in a terminal."}`
        );
      }
      return Reflect.get(target, property, receiver);
    },
  });

export const clackPrompts = requireTerminal<PromptClient>(
  {
    addAuth: async () =>
      unwrapPrompt(
        await confirm({
          initialValue: false,
          message: "Add authentication?",
        })
      ),
    addDatabase: async () =>
      unwrapPrompt(
        await confirm({
          initialValue: false,
          message: "Add a database?",
        })
      ),
    addElectron: async () =>
      unwrapPrompt(
        await confirm({
          initialValue: false,
          message: "Add Electron?",
        })
      ),
    addPayments: async () =>
      unwrapPrompt(
        await confirm({
          initialValue: false,
          message: "Add Stripe payments?",
        })
      ),
    projectName: async () =>
      unwrapPrompt(
        await text({
          message: "Project name",
          placeholder: "Acme Books",
          validate: validateProjectName,
        })
      ),
    selectApps: async () =>
      unwrapPrompt(
        await multiselect<AppChoice>({
          message: "Select apps",
          options: [
            {
              hint: "apps/web",
              label: "Marketing site",
              value: "marketing",
            },
            { hint: "apps/app", label: "App", value: "app" },
          ],
          required: true,
        })
      ),
    selectFramework: async () =>
      unwrapPrompt(
        await select<Framework>({
          initialValue: "next",
          message: "Framework",
          options: [
            { label: "Next.js", value: "next" },
            { label: "TanStack Start", value: "tanstack" },
          ],
        })
      ),
  },
  {
    addAuth: "--preset",
    addDatabase: "--preset",
    addElectron: "--preset",
    addPayments: "--preset",
    projectName: "--name",
    selectApps: "--preset",
    selectFramework: "--preset",
  }
);
