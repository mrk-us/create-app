import type { CANCEL_SYMBOL } from "@clack/prompts";
import {
  confirm,
  isCancel,
  note,
  password,
  select,
  text,
} from "@clack/prompts";

import { PromptCancelledError, requireTerminal } from "./clack-prompts";

const CONVEX_DASHBOARD_URL = "https://dashboard.convex.dev/";
const CLOUDFLARE_API_TOKENS_URL =
  "https://dash.cloudflare.com/profile/api-tokens";
const CLOUDFLARE_DASHBOARD_URL = "https://dash.cloudflare.com/";
export const CLOUDFLARE_ACCOUNT_ID_PATTERN = /^[a-f0-9]{32}$/iu;
export const DEFAULT_EMAIL_FROM = "no-reply@unremarkable.design";
const STRIPE_DASHBOARD_URL = "https://dashboard.stripe.com/";
export const STRIPE_TEST_KEY_PATTERN = /^(?:rk_test_|sk_test_)/u;

export type StripeClaimChoice = "claimed" | "dashboard";
export type StripeSetupMethod = "claimable" | "dashboard";

export interface ProvisionPromptClient {
  confirmProvisioning: (summary: string) => Promise<boolean>;
  cloudflareAccountId: () => Promise<string>;
  cloudflareEmailApiToken: () => Promise<string>;
  convexTeam: (suggestedTeam?: string) => Promise<string>;
  stripeApiKey: () => Promise<string>;
  stripeClaimChoice: (
    claimUrl: string,
    expiresAt?: string
  ) => Promise<StripeClaimChoice>;
  stripeEmail: (suggestedEmail?: string) => Promise<string>;
  stripeSetupMethod: () => Promise<StripeSetupMethod>;
}

const unwrapPrompt = <Value>(value: Value | typeof CANCEL_SYMBOL): Value => {
  if (isCancel(value)) {
    throw new PromptCancelledError();
  }
  return value;
};

const required = (value: string | undefined): string | undefined =>
  value?.trim() ? undefined : "This value is required.";

const cloudflareAccountId = (value: string | undefined): string | undefined =>
  CLOUDFLARE_ACCOUNT_ID_PATTERN.test(value?.trim() ?? "")
    ? undefined
    : "Enter the 32-character account ID.";

const email = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim() ?? "";
  if (!trimmed.includes("@")) {
    return "Enter an email address.";
  }
  return undefined;
};

const stripeTestKey = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim() ?? "";
  if (!STRIPE_TEST_KEY_PATTERN.test(trimmed)) {
    return "Enter a sandbox test key beginning with rk_test_ or sk_test_.";
  }
  return undefined;
};

export const clackProviderPrompts = requireTerminal<ProvisionPromptClient>(
  {
    confirmProvisioning: async (summary) =>
      unwrapPrompt(
        await confirm({
          initialValue: true,
          message: `Create these development resources?\n${summary}`,
        })
      ),
    cloudflareAccountId: async () =>
      unwrapPrompt(
        await text({
          message: `Cloudflare account ID\nCopy it from the account home at ${CLOUDFLARE_DASHBOARD_URL}`,
          validate: cloudflareAccountId,
        })
      ).trim(),
    cloudflareEmailApiToken: async () =>
      unwrapPrompt(
        await password({
          mask: "•",
          message: `Cloudflare Email Sending API token\nCreate one scoped to that account with Email Sending Edit permission at ${CLOUDFLARE_API_TOKENS_URL}`,
          validate: required,
        })
      ).trim(),
    convexTeam: async (suggestedTeam) =>
      unwrapPrompt(
        await text({
          ...(suggestedTeam ? { initialValue: suggestedTeam } : {}),
          message: `Convex team slug\nFind it at ${CONVEX_DASHBOARD_URL}`,
          placeholder: "my-team",
          validate: required,
        })
      ).trim(),
    stripeApiKey: async () => {
      note(
        `1. Open ${STRIPE_DASHBOARD_URL}\n2. Account picker > Switch to sandbox > Manage sandboxes > Create sandbox\n3. Open the sandbox, then go to Developers > API keys\n4. Create a restricted test key, or reveal the standard test secret key`,
        "Stripe Dashboard sandbox"
      );
      return unwrapPrompt(
        await password({
          mask: "•",
          message: "Stripe sandbox API key",
          validate: stripeTestKey,
        })
      ).trim();
    },
    stripeClaimChoice: async (claimUrl, expiresAt) => {
      note(
        `${claimUrl}${expiresAt ? `\n\nClaim before ${expiresAt}.` : ""}`,
        "Claim the Stripe sandbox"
      );
      return unwrapPrompt(
        await select<StripeClaimChoice>({
          initialValue: "claimed",
          message: "Stripe sandbox ownership",
          options: [
            {
              hint: "Continue with the temporary sandbox",
              label: "I claimed this sandbox",
              value: "claimed",
            },
            {
              hint: "Use a sandbox under your existing Stripe account",
              label: "Use a Dashboard sandbox instead",
              value: "dashboard",
            },
          ],
        })
      );
    },
    stripeEmail: async (suggestedEmail) =>
      unwrapPrompt(
        await text({
          ...(suggestedEmail ? { initialValue: suggestedEmail } : {}),
          message: "Email for the Stripe sandbox",
          validate: email,
        })
      ).trim(),
    stripeSetupMethod: async () =>
      unwrapPrompt(
        await select<StripeSetupMethod>({
          initialValue: "dashboard",
          message: "Stripe sandbox",
          options: [
            {
              hint: "Recommended if you already have a Stripe account",
              label: "Use a Dashboard sandbox",
              value: "dashboard",
            },
            {
              hint: "No account required, but it expires unless claimed",
              label: "Create a temporary claimable sandbox",
              value: "claimable",
            },
          ],
        })
      ),
  },
  {
    cloudflareAccountId: "CLOUDFLARE_ACCOUNT_ID",
    cloudflareEmailApiToken: "CLOUDFLARE_EMAIL_API_TOKEN",
    confirmProvisioning: "--yes",
    convexTeam: "CONVEX_TEAM",
    stripeApiKey: "STRIPE_SECRET_KEY",
    stripeSetupMethod: "STRIPE_SECRET_KEY",
  }
);
