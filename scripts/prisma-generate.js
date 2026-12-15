const { spawnSync } = require("child_process");

const { resolveEnvFile } = require("./env-preference");

const args = process.argv.slice(2);

let envFile;

const envIndex = args.indexOf("-e");

// if (envIndex !== -1 && args[envIndex + 1]) {
//   envFile = args[envIndex + 1];
// }

// if (args[0] === "-e" && args[1]) {
//   envFile = args[1];
//   args.splice(0, 2);
// }

if (envIndex !== -1) {
  if (!args[envIndex + 1]) {
    console.error("Missing environment file after -e");
    process.exit(1);
  }

  envFile = args[envIndex + 1];

  // Remove -e and its value
  args.splice(envIndex, 2);
}

envFile = resolveEnvFile(envFile);

console.log(`Using environment: ${envFile}`);

const result = spawnSync(
  "npx",
  ["dotenv", "-e", envFile, "--", "prisma", "generate", ...args],
  {
    stdio: "inherit",
    shell: true,
  }
);

process.exit(result.status ?? 1);