#!/usr/bin/env node
/**
 * Executable CLI entrypoint for sovereign-file-intake.
 *
 * @packageDocumentation
 */
import { runCli } from "./cli.js";
import { PACKAGE_VERSION } from "./feedback.js";
import { buildAgeHintLine, TOOL_RELEASE_DATE } from "./updateNotice.js";

const argv = process.argv.slice(2);
try {
  const exitCode = await runCli(argv, {
    stdout: (text: string) => {
      process.stdout.write(text + "\n");
    },
    stderr: (text: string) => {
      process.stderr.write(text + "\n");
    },
    isTTY: Boolean(process.stdout.isTTY),
    isCI: process.env.CI === "true" || process.env.CI === "1",
    ...(process.argv[1] !== undefined ? { scriptPath: process.argv[1] } : {}),
    env: process.env,
  });

  const ageHint = buildAgeHintLine({
    toolName: "sovereign-file-intake",
    version: PACKAGE_VERSION,
    releaseDate: TOOL_RELEASE_DATE,
    now: new Date(),
    isStderrTty: Boolean(process.stderr.isTTY),
    argv,
    env: process.env,
  });
  if (ageHint !== null) process.stderr.write(ageHint + "\n");

  process.exitCode = Number.isInteger(exitCode) ? exitCode : 1;
} catch {
  process.stderr.write("Error: Unexpected CLI failure.\n");
  process.exitCode = 1;
}
