
const { spawnSync } = require("child_process");
const dotenv = require("dotenv");
const path = require("path");
const fs = require("fs");

const args = process.argv.slice(2);

let envFile = ".env.development";

const envIndex = args.indexOf("-e");

if (envIndex !== -1) {
  if (!args[envIndex + 1]) {
    console.error("Missing environment file after -e");
    process.exit(1);
  }

  envFile = args[envIndex + 1];
  args.splice(envIndex, 2);
}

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
const prismaCli = require.resolve("prisma");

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
