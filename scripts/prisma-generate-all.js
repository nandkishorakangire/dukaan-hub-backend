const { spawnSync } = require('child_process');
const dotenv = require('dotenv');
const fs = require('fs');
const path = require('path');

const { resolveEnvFile } = require('./env-preference');

const args = process.argv.slice(2);

let envFile;

const envIndex = args.indexOf('-e');

if (envIndex !== -1) {
  if (!args[envIndex + 1]) {
    console.error('Missing environment file after -e');
    process.exit(1);
  }

  envFile = args[envIndex + 1];
  args.splice(envIndex, 2);
}

envFile = resolveEnvFile(envFile);

// Vercel injects environment variables directly into process.env.
const isVercel = process.env.VERCEL === '1';

if (!isVercel) {
  const envPath = path.resolve(envFile);

  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
    console.log(`Loaded environment: ${envFile}`);
  } else {
    console.log(`Environment file not found: ${envFile}`);
  }
} else {
  console.log('Using Vercel environment variables');
}

const configs = [
  null,
  'prisma.monitor.local.config.ts',
  'prisma.monitor.config.ts',
  'prisma.admin-personal.local.config.ts',
  'prisma.admin-personal.config.ts',
  'prisma.streaming.config.ts',
];

for (const config of configs) {
  console.log(`\nGenerating: ${config ?? 'default'}`);

  const prismaBin = path.resolve(
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'prisma.cmd' : 'prisma',
  );

  const result = spawnSync(
    prismaBin,
    [
      'generate',
      ...(config ? ['--config', config] : []),
      ...args
    ],
    {
      stdio: 'inherit',
      env: process.env,
      shell: process.platform === 'win32',
    },
  );

  if (result.error) {
    console.error(result.error);
    process.exit(1);
  }

  if (result.status !== 0) {
    console.error(`Generation failed: ${config ?? 'default'}`);
    process.exit(result.status ?? 1);
  }
}

console.log('\nAll Prisma clients generated successfully!');
