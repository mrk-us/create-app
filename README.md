# @mrk-us/create-app

Interactive Bun CLI for composing projects from [`mrk-us/starter-boilerplate`](https://github.com/mrk-us/starter-boilerplate).

Requires Bun 1.4.4 or newer, Node.js 26.0.0 or newer, and Git. The CLI checks the `node` executable on `PATH` before starting the prompts.

Run the published CLI with:

```sh
bunx @mrk-us/create-app
```

Every prompt also has a flag or environment variable, listed by `--help`, so an agent can run the CLI without a terminal. [`AGENTS.md`](https://github.com/mrk-us/create-app/blob/main/AGENTS.md) gives agents the full procedure, including which keys to ask the user for.

The published CLI downloads the latest commit on the starter's `main` branch and prints its short hash, so a change to the starter reaches new projects without a CLI release.

On the current development machine, activate the installed Node.js 26 runtime with:

```sh
export PATH="$HOME/.local/share/vite-plus/js_runtime/node/26.13.0/bin:$PATH"
node --version
```

## Local development

Install dependencies:

```sh
bun install
```

Run against a local template checkout:

```sh
bun run dev --template-path /Users/markus/Dev/starter-boilerplate
```

The CLI creates the project in the current directory. Passing `--template-path` replaces the downloaded download with a local Git checkout for template development.

Use `--skip-install` while iterating on prompts and file composition. It also skips the generated project's checks, skill installation, provider setup, and initial commit. Run `--resume` on the project to finish them:

```sh
bun run dev --template-path /Users/markus/Dev/starter-boilerplate --skip-install
```

Use `--skip-provision` to install and validate a generated project without creating cloud resources. Run `--resume` on the project to set up providers later:

```sh
bun run dev --template-path /Users/markus/Dev/starter-boilerplate --skip-provision
```

## Project skills and initial commit

Every normal generation installs the official Turborepo, Ultracite and shadcn/ui skills under `.agents/skills`, fresh from their sources.

Install skills from [`mrk-us/skills`](https://github.com/mrk-us/skills) manually to choose which skills and versions to use.

The selected architecture adds its own guidance:

- Next.js installs the skills published by `vercel/next.js` when either the marketing site or product app uses Next.js.
- Convex runs `bunx convex ai-files install` after provider setup, so the committed guidelines, `AGENTS.md` section and Convex skills are current.
- WorkOS installs `workos/skills`.
- Stripe installs the skills published by `https://docs.stripe.com`.
- Cloudflare Email Service installs `cloudflare-email-service` from `cloudflare/skills`.
- React Email installs only the `react-email` skill from `resend/resend-skills`.

Skills install for Claude Code and Codex, whichever agents the machine has. If a skill fails to install, the CLI prints the command to retry and setup continues.

After project and provider setup completes, the CLI stages every generated file and creates the repository's first commit with the message `init` on `main`. It also creates a `production` branch at the same commit and leaves `main` checked out. If provider setup is interrupted, `--resume` creates the commit and both branches after setup finishes. If provider setup or the Convex AI files change an already committed project, `--resume` commits those files to `main` and leaves `production` at `init`.

## Development provider setup

Selections that include Convex now continue into provider setup after the source passes static checks. Before creating anything, the CLI lists the resources and asks for confirmation.

The complete WorkOS, Cloudflare Email Service, and Stripe selection does the following:

1. Creates a Convex project and cloud development deployment.
2. Uses Convex's AuthKit development integration to create and configure the WorkOS environment.
3. Creates the WorkOS webhook for the generated Convex HTTP endpoint.
4. Stores the Cloudflare account ID and Email Sending API token for the generated app. Enter them through the prompts or supply them as `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_EMAIL_API_TOKEN`. Create the token scoped to that account with Email Sending Edit permission. Email sends from `no-reply@unremarkable.design` unless `EMAIL_FROM` names another sender.
5. Asks whether to use a sandbox from the Stripe Dashboard or create a temporary claimable sandbox. The Dashboard path is the default. It directs you to the sandbox manager and asks for a sandbox test API key, or reads it from `STRIPE_SECRET_KEY`. The temporary path prints its claim link before setup continues and can switch to a Dashboard sandbox if claiming is unavailable.
6. Adds the Pro product, the `pro_monthly` USD 8 price, the `pro_yearly` USD 80 price, a customer portal configuration, and the required webhook to the selected Stripe sandbox.
7. Writes ignored local environment files at `.env.local`, `apps/app/.env.local`, and `packages/backend/.env.local`. Server secrets are also stored on the Convex development deployment.
8. Pushes the configured Convex functions once more so `bun run dev` can start with the complete environment.

Cloudflare only delivers from a domain with [Email Sending](https://developers.cloudflare.com/email-service/get-started/send-emails/) enabled. The CLI does not check the token or domain, so a wrong value shows up when the app sends its first email.

Stripe automatic tax is not enabled. Configure registrations and tax behavior before using the billing flow in production.

Stripe does not require live account activation to use a Dashboard sandbox. Create one from the account picker under Switch to sandbox > Manage sandboxes, then copy a restricted test key from Developers > API keys. A standard `sk_test_` sandbox key also works, but a restricted key is preferable.

Setup progress lives in the ignored `.starter/setup-state.json`. The file contains resource IDs and stage status, not API keys or webhook secrets. Once setup and the initial commit finish, the CLI deletes `.starter`, so the project keeps no trace of create-app. When a project has no setup state and no commit yet, `--resume` first runs the install, checks, and skill installation that did not finish. Resume an interrupted local run with:

```sh
bun run /Users/markus/Dev/create-app/src/index.ts --resume ./acme-books
```

The published command is:

```sh
bunx @mrk-us/create-app --resume ./acme-books
```

## Local `bunx` test

Register the package once:

```sh
bun link
```

Then link it into a scratch project and invoke the package by its published name:

```sh
mkdir -p /tmp/create-app-consumer
cd /tmp/create-app-consumer
bun init -y
bun link @mrk-us/create-app --no-save
bunx --bun --no-install @mrk-us/create-app \
  --template-path /Users/markus/Dev/starter-boilerplate
```

Run `bun unlink` in this repository when the link is no longer needed.

## Checks

```sh
bun run validate
```

## Package rehearsal

```sh
bun pm pack
```

Install the resulting tarball in a clean scratch project to test the published `create-app` executable without publishing it.

Provider prompts enforce the V1 dependency rules. The setup only creates development resources. It does not create production deployments, live Stripe resources, domains, or deployment-platform configuration.
