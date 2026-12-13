const { spawnSync } = require("child_process");
const dotenv = require("dotenv");

dotenv.config({
  path: envPath,
});

const isVercel = process.env.VERCEL === "1";

if (!isVercel && fs.existsSync(envPath)) {
  dotenv.config({ path: envPath });
}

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

const configs = [
  null,
  "prisma.monitor.local.config.ts",
  "prisma.monitor.config.ts",
  "prisma.admin-personal.local.config.ts",
  "prisma.admin-personal.config.ts",
];

for (const config of configs) {
  console.log(`\nGenerating: ${config ?? "default"}`);
  console.log(`Environment: ${envFile}`);

//   const prismaArgs = [
//     "dotenv",
//     "-e",
//     envFile,
//     "--",
//     "prisma",
//     "generate",
//     ...(config ? ["--config", config] : []),
//     ...args,
//   ];

//   const result = spawnSync("npx", prismaArgs, {
//     stdio: "inherit",
//     shell: true,
//   });

  const result = spawnSync(
    process.execPath,
    [
      require.resolve("prisma"),
      "generate",
      ...(config ? ["--config", config] : []),
      ...args,
    ],
    {
      stdio: "inherit",
      env: process.env,
    }
  );

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}