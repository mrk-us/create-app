# create-app

Bun CLI, published as `@mrk-us/create-app`, that generates a project from the latest `main` of `mrk-us/starter-boilerplate` and provisions its development providers.

## Provision a project for the user

The CLI runs without a terminal when every answer arrives as a flag or environment variable. A missing answer stops the run with the flag or variable to pass. Work from `~/Dev` unless the user names another parent folder.

1. **Collect the stack.** Ask in one message for whatever the user has not given: project name; marketing site, app, or both. For an app also ask: Next.js or TanStack Start, authentication (WorkOS and Resend, which adds Convex), a Convex database when there is no authentication, Stripe (requires authentication), Electron. Turn the answers into a preset: `marketing-only`, or `<next|tanstack>-<plain|convex|auth|stripe>[-marketing][-electron]` in that order, such as `next-stripe-marketing`. Done when you have a name and a preset.
2. **Check the machine.** `node --version` is 26 or newer, `bun --version` is 1.4.4 or newer, `git config user.name` and `git config user.email` are set, and `<parent>/<slug>` does not exist (the slug is the name lowercased with hyphens). Report anything missing to the user and wait for them to fix it.
3. **Collect provider access.** Skip this step for `marketing-only` and `-plain` presets. Collect keys only through your harness's secret prompt, never in ordinary chat. Without a secret prompt, tell the user which variables the preset needs and have them run the step 5 command in their own terminal. Keys go only into environment variables on that command. The CLI removes them from its environment at startup, passes each to the provider commands that use it, and stores them in the ignored `.env.local` files and on the Convex deployment.
   - **Convex** (every other preset): run `bunx convex login status`. When it reports no login, ask the user to run `bunx convex login` in their own terminal (it signs in through the browser), then check again. When the status lists more than one team, ask which team slug to use: `CONVEX_TEAM`.
   - **Resend** (`auth` and `stripe`): a full-access API key from https://resend.com/api-keys: `CREATE_APP_RESEND_API_KEY`. The sender address: `RESEND_FROM_EMAIL`. `onboarding@resend.dev` works without a domain but only delivers to the Resend account's own address.
   - **Stripe** (`stripe`): the user creates a sandbox in the Stripe Dashboard (account picker > Switch to sandbox > Manage sandboxes > Create sandbox), opens it, and creates a restricted test key under Developers > API keys (the standard `sk_test_` key also works): `CREATE_APP_STRIPE_API_KEY`.
   - **WorkOS** needs no key. Convex creates the WorkOS environment.

   Done when every variable the preset uses has a value.
4. **Confirm the resources.** Skip this step for `marketing-only` and `-plain` presets, which create no cloud resources. Otherwise tell the user what the run creates and get a yes: a Convex project and dev deployment; with authentication, a WorkOS environment and webhook and a Resend webhook; with Stripe, a Pro product with `<slug>_pro_monthly` and `<slug>_pro_yearly` prices, a customer portal configuration and a webhook in the sandbox. Their yes is what `--yes` passes on.
5. **Run it.** Leave out the variables the preset does not use:

   ```bash
   cd ~/Dev
   CONVEX_TEAM=... CREATE_APP_RESEND_API_KEY=... RESEND_FROM_EMAIL=... CREATE_APP_STRIPE_API_KEY=... \
     bunx @mrk-us/create-app@latest --name "Acme Books" --preset next-stripe-marketing --yes
   ```

   It installs, checks, installs agent skills, sets up providers, refreshes the Convex AI files and commits `init`, which takes several minutes. Done when it prints `Created <name>` and exits 0.
6. **Recover from a failure.** Fix the cause the error names. When the error ends with a `--resume` command, run `bunx @mrk-us/create-app@latest --resume <path> --yes` with the same environment variables; otherwise repeat step 5. Resume from the existing folder every time: `.starter/setup-state.json` records what already exists, so finished steps are skipped. A lost provider reply can still leave a duplicate: when the output says `An earlier attempt may have created a ...`, ask the user to check that provider's dashboard and remove the extra one. One failure needs the user: `Cannot provision WorkOS AuthKit in non-interactive mode` means the Convex team has never used AuthKit, so the user runs the resume command once in their own terminal to create the WorkOS team.
7. **Hand back.** Pass on the notes the CLI printed, which are actions for the user: turning off the WorkOS default emails, claiming a temporary Stripe sandbox, the Resend test sender's limit. Then give the project path and `cd <slug> && bun run dev`.

## Developing create-app

- `bun run validate` - Biome and Oxlint checks, typecheck, tests and build.
- `oxlint-plugin` - Custom Oxlint rules, named `repo/*`, copied from the starter's `packages/oxlint-plugin`, which has their tests. Change them there first.
- `bun test` composes from a starter checkout at `../starter-boilerplate`. `CREATE_APP_TEMPLATE_PATH=<checkout> bun run dev` runs the CLI against a local starter.
- `composeProject` in `src/generate.ts` calls the starter's `.starter/compose.ts` with flags the starter must accept. The released CLI always downloads the starter's latest `main`, so a change to those flags ships together with the matching starter change.
- `oxfmt.format.mts` re-exports Ultracite's Oxfmt preset, so files the CLI writes into a project match that project's own formatting.
