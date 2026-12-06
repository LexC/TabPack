// @ts-check
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const env = { ...process.env };

if (process.platform === "linux" && hasWindowsTempPath(env)) {
  env.TMPDIR = "/tmp";
  env.TMP = "/tmp";
  env.TEMP = "/tmp";
}

// Run the Playwright CLI through the current Node binary. Spawning npx.cmd
// directly fails on Windows (Node refuses to spawn .cmd files without a shell).
const playwrightCli = createRequire(import.meta.url).resolve("@playwright/test/cli");
const outputDirectory = env.PLAYWRIGHT_OUTPUT_DIR || path.join(env.TMPDIR || os.tmpdir(), "tabpack-playwright-results");
const child = spawn(process.execPath, [playwrightCli, "test", "tests/e2e", `--output=${outputDirectory}`, ...process.argv.slice(2)], {
  env,
  stdio: "inherit"
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }

  process.exitCode = code ?? 1;
});

child.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});

function hasWindowsTempPath(environment) {
  return [environment.TMPDIR, environment.TMP, environment.TEMP].some((value) => {
    return typeof value === "string" && value.toLowerCase().startsWith("/mnt/c/");
  });
}
