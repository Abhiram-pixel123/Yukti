const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const frontendRoot = path.resolve(__dirname, "..");
const outputDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yukti-audio-test-"));
const typeScriptCompiler = path.join(frontendRoot, "node_modules", "typescript", "bin", "tsc");

function runNode(args) {
  const result = spawnSync(process.execPath, args, { cwd: frontendRoot, stdio: "inherit" });
  if (result.error) throw result.error;
  return result.status === null ? 1 : result.status;
}

try {
  const compileStatus = runNode([
    typeScriptCompiler,
    "--target", "ES2020",
    "--module", "commonjs",
    "--moduleResolution", "node",
    "--esModuleInterop",
    "--types", "node",
    "--outDir", outputDirectory,
    path.join(frontendRoot, "src", "lib", "audio.ts"),
    path.join(frontendRoot, "tests", "audio.test.ts"),
  ]);
  if (compileStatus !== 0) process.exitCode = compileStatus;
  else process.exitCode = runNode(["--test", path.join(outputDirectory, "tests", "audio.test.js")]);
} finally {
  fs.rmSync(outputDirectory, { recursive: true, force: true });
}
