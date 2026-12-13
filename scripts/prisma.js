
const { spawnSync } = require("child_process");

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

if (!args.length) {
  console.error("Missing Prisma command.");
  process.exit(1);
}

console.log(`Using environment: ${envFile}`);
console.log(`Running: prisma ${args.join(" ")}`);

const result = spawnSync(
  "npx",
  ["dotenv", "-e", envFile, "--", "prisma", ...args],
  {
    stdio: "inherit",
    shell: true,
  }
);

process.exit(result.status ?? 1);
