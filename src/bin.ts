#!/usr/bin/env node
/**
 * Executable CLI entrypoint for sovereign-file-intake.
 *
 * @packageDocumentation
 */
import { runCli } from "./cli.js";

const exitCode = await runCli(process.argv.slice(2));
process.exit(exitCode);
