import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";

import { readEnvFile } from "../src/setup-files";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((path) => rm(path, { force: true, recursive: true }))
  );
});

describe("environment files", () => {
  test("removes Convex inline comments from unquoted values", async () => {
    const directory = await mkdtemp(nodePath.join(tmpdir(), "create-app-env-"));
    temporaryDirectories.push(directory);
    const path = nodePath.join(directory, ".env.local");
    await writeFile(
      path,
      [
        "CONVEX_DEPLOYMENT=dev:example-deployment-123 # team: example-team, project: example-project",
        'QUOTED="value # retained"',
        "",
      ].join("\n"),
      "utf-8"
    );

    expect(await readEnvFile(path)).toEqual({
      CONVEX_DEPLOYMENT: "dev:example-deployment-123",
      QUOTED: "value # retained",
    });
  });
});
