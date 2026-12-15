
const { spawnSync } = require("child_process");
const dotenv = require("dotenv");
const path = require("path");
const fs = require("fs");

const { resolveEnvFile } = require("./env-preference");

const args = process.argv.slice(2);

let envFile;

const envIndex = args.indexOf("-e");

if (envIndex !== -1) {
  if (!args[envIndex + 1]) {
    console.error("Missing environment file after -e");
    process.exit(1);
  }

  envFile = args[envIndex + 1];
  args.splice(envIndex, 2);
}

envFile = resolveEnvFile(envFile);

// Load environment file if it exists.
// Existing environment variables take precedence.
const envPath = path.resolve(envFile);

console.log(`Using environment: ${envFile}`);

if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath });
} else {
  console.log(`Environment file not found: ${envFile}`);
  console.log("Using existing process environment variables.");
}

if (!args.length) {
  console.error("Missing Prisma command.");
  process.exit(1);
}

console.log(`Using environment path: ${envPath}`);
console.log(`Running: prisma ${args.join(" ")}`);
// Execute locally installed Prisma CLI without npx.
// Resolve the CLI entry directly (package exports can point to files missing in a broken install).
let prismaCli;
try {
  prismaCli = require.resolve("prisma/build/index.js");
} catch {
  prismaCli = require.resolve("prisma");
}

const result = spawnSync(
  process.execPath,
  [prismaCli, ...args],
  {
    stdio: "inherit",
    env: process.env,
  }
);

if (result.error) {
  console.error(result.error);
  process.exit(1);
}

process.exit(result.status ?? 1);
