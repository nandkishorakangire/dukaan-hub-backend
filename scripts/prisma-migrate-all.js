
const { spawnSync } = require("child_process");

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

const configs = [
  null,
  "prisma.monitor.local.config.ts",
  "prisma.monitor.config.ts",
  "prisma.admin-personal.local.config.ts",
  "prisma.admin-personal.config.ts",
  "prisma.streaming.config.ts",
];

for (const config of configs) {
  console.log(`\nMigrating: ${config ?? "default"}`);
  console.log(`Environment: ${envFile}`);

  const prismaArgs = [
    "dotenv",
    "-e",
    envFile,
    "--",
    "prisma",
    "migrate",
    "dev",
    ...(config ? ["--config", config] : []),
    ...args,
  ];

  const result = spawnSync("npx", prismaArgs, {
    stdio: "inherit",
    shell: true,
  });

  if (result.status !== 0) {
    console.error(`Migration failed: ${config ?? "default"}`);
    process.exit(result.status ?? 1);
  }
}

console.log("\nAll migrations completed successfully!");
