#!/usr/bin/env node

import { select, input } from '@inquirer/prompts';
import { spawnSync } from 'node:child_process';
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { MONITOR_LOCAL_DATABASE_URL, ADMIN_PERSONAL_LOCAL_DATABASE_URL } = require('../src/config/db-defaults.js');

const nodeEnvironments = {
  development: {
    label: 'Development',
    envFile: '.env.development',
  },
  test: {
    label: 'Test',
    envFile: '.env.test',
  },
  production: {
    label: 'Production',
    envFile: '.env.production',
  },
};

const databases = {
  all: {
    label: 'ALL DATABASES',
    isAll: true,
  },
  default: {
    label: 'Default',
    config: './prisma.config.ts',
    schema: './prisma/schema.prisma',
    migrations: './prisma/migrations',
    urlKeys: ['DIRECT_DATABASE_URL', 'DATABASE_URL'],
  },
  admin: {
    label: 'Admin Personal',
    config: './prisma.admin-personal.config.ts',
    schema: './prisma/admin-personal/admin-personal.schema.prisma',
    migrations: './prisma/admin-personal/migrations',
    urlKeys: [
      'ADMIN_PERSONAL_PRIMARY_DATABASE_URL',
      'ADMIN_PERSONAL_LOCAL_DATABASE_URL',
      'DATABASE_URL',
    ],
  },
  'admin-local': {
    label: 'Admin Personal Local',
    config: './prisma.admin-personal.local.config.ts',
    schema: './prisma/admin-personal/local/admin-personal.schema.prisma',
    migrations: './prisma/admin-personal/local/migrations',
    urlKeys: ['ADMIN_PERSONAL_LOCAL_DATABASE_URL'],
    fallbackUrl: ADMIN_PERSONAL_LOCAL_DATABASE_URL,
  },
  monitor: {
    label: 'Monitor',
    config: './prisma.monitor.config.ts',
    schema: './prisma/monitor/monitor.schema.prisma',
    migrations: './prisma/monitor/migrations',
    // Matches the current monitor.prisma.config.ts
    urlKeys: ['MONITOR_PRIMARY_DATABASE_URL', 'MONITOR_LOCAL_DATABASE_URL'],
  },
  'monitor-local': {
    label: 'Monitor Local',
    config: './prisma.monitor.local.config.ts',
    schema: './prisma/monitor/local/monitor.schema.prisma',
    migrations: './prisma/monitor/local/migrations',
    urlKeys: ['MONITOR_PRIMARY_DATABASE_URL', 'MONITOR_LOCAL_DATABASE_URL'],
    fallbackUrl: MONITOR_LOCAL_DATABASE_URL,
  },
  streaming: {
    label: 'Streaming / OTT',
    config: './prisma.streaming.config.ts',
    schema: './prisma/streaming/streaming.schema.prisma',
    migrations: './prisma/streaming/migrations',
    urlKeys: ['STREAMING_DATABASE_URL'],
  },
};

const operations = {
  migrate: ['migrate', 'dev'],
  deploy: ['migrate', 'deploy'],
  generate: ['generate'],
  push: ['db', 'push'],
  seed: ['db', 'seed'],
  studio: ['studio'],
  status: ['migrate', 'status'],
  'hard-reset': null,
};

const productionBlockedOperations = [
  'migrate',
  'push',
  'hard-reset',
];

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const projectRoot = path.resolve(__dirname, '..');

// Resolve Prisma CLI
function getPrismaBin() {
  const packagePath = path.join(
    projectRoot,
    'node_modules',
    'prisma',
    'package.json'
  );

  if (!fs.existsSync(packagePath)) {
    throw new Error('Prisma package not found. Run npm install.');
  }

  const prismaPackage = JSON.parse(
    fs.readFileSync(packagePath, 'utf8')
  );

  const bin = typeof prismaPackage.bin === 'string'
    ? prismaPackage.bin
    : prismaPackage.bin?.prisma;

  if (!bin) {
    throw new Error('Could not resolve Prisma CLI executable.');
  }

  return path.resolve(path.dirname(packagePath), bin);
}

// Execute Prisma CLI
function executePrisma(prismaBin, args, env, inputData) {
  const result = spawnSync(
    process.execPath,
    [prismaBin, ...args],
    {
      cwd: projectRoot,
      stdio: inputData === undefined
        ? 'inherit'
        : ['pipe', 'inherit', 'inherit'],
      input: inputData,
      env,
      encoding: 'utf8',
      windowsHide: false,
    }
  );

  if (result.error) {
    throw result.error;
  }

  if (result.signal) {
    throw new Error(
      `Prisma process terminated by ${result.signal}`
    );
  }

  if (result.status === 130) {
    throw new Error(
      'Prisma operation was interrupted (exit code 130).'
    );
  }

  if (result.status !== 0) {
    throw new Error(
      `Prisma command failed with exit code ${result.status ?? 1}`
    );
  }
}


// Get datasource URL from selected environment
// Resolve datasource URL from selected environment
function getDatabaseUrl(database, env) {
  // 1. Check configured environment URL keys in priority order
  for (const key of database.urlKeys ?? []) {
    const url = env[key]?.trim();

    if (url) {
      return {
        url,
        source: 'urlKey',
        key,
      };
    }

    console.warn(`Database URL not found in env variable: ${key}`);
  }

  // 2. Use fallback URL if no environment URL was found
  if (database.fallbackUrl) {
    return {
      url: database.fallbackUrl,
      source: 'fallback',
      key: null,
    };
  }

  // 3. No URL available
  return null;
}

// Reset PostgreSQL schema
function resetPostgresSchema(prismaBin, configArgs, env, databaseUrl) {
  let schemaName = 'public';

  try {
    const parsedUrl = new URL(databaseUrl);
    schemaName = parsedUrl.searchParams.get('schema') || 'public';
  } catch {
    throw new Error('Invalid PostgreSQL database URL.');
  }

  // Safely quote PostgreSQL schema identifier
  const quotedSchema = `"${schemaName.replace(/"/g, '""')}"`;

  const sql = `
    DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE;
    CREATE SCHEMA ${quotedSchema};
  `;

  console.log(`Resetting PostgreSQL schema: ${schemaName}`);

  executePrisma(
    prismaBin,
    ['db', 'execute', '--stdin', ...configArgs],
    env,
    sql
  );
}

// Reset SQLite database file
function resetSqliteDatabase(database, databaseUrl) {
  if (!databaseUrl.startsWith('file:')) {
    throw new Error('Invalid SQLite database URL.');
  }

  const filePath = decodeURIComponent(
    databaseUrl.slice(5).split('?')[0]
  );

  if (!filePath || filePath === ':memory:') {
    throw new Error('Cannot hard-reset an in-memory SQLite database.');
  }

  const dbFile = path.isAbsolute(filePath)
    ? filePath
    : path.resolve(projectRoot, filePath);
  
  if(!fs.existsSync(dbFile)) {
    throw new Error(`SQLite database file ${dbFile} does not exists`);
  }
  console.log(`Resetting SQLite database: ${dbFile}`);

  // Remove database and SQLite auxiliary files
  for (const file of [
    dbFile,
    `${dbFile}-wal`,
    `${dbFile}-shm`,
    `${dbFile}-journal`,
  ]) {
    fs.rmSync(file, { force: true });
  }
}

// Perform complete hard reset
async function hardReset({
  prismaBin,
  database,
  configArgs,
  env,
}) {
  const schemaFile = path.resolve(projectRoot, database.schema);
  const migrationsDir = path.resolve(projectRoot, database.migrations);

  // Validate schema
  if (!fs.existsSync(schemaFile)) {
    throw new Error(`Schema not found: ${schemaFile}`);
  }

  // Detect database provider
  const schemaContent = fs.readFileSync(schemaFile, 'utf8');

  const datasourceMatch = schemaContent.match(
    /datasource\s+\w+\s*\{([\s\S]*?)\}/
  );

  if (!datasourceMatch) {
    throw new Error('Could not find Prisma datasource block.');
  }

  const providerMatch = datasourceMatch[1].match(
    /provider\s*=\s*["']([^"']+)["']/
  );

  if (!providerMatch) {
    throw new Error('Could not detect Prisma datasource provider.');
  }

  const provider = providerMatch[1];

  if (!['postgresql', 'sqlite'].includes(provider)) {
    throw new Error(
      `Hard reset does not support provider "${provider}".`
    );
  }

  const databaseUrl = getDatabaseUrl(database, env).url;

  if (!databaseUrl) {
    throw new Error(
      'Database connection URL is missing from the selected environment.'
    );
  }

  // Confirm database URL matches the schema provider
  if (
    (provider === 'postgresql' && !/^postgres(ql)?:\/\//.test(databaseUrl)) ||
    (provider === 'sqlite' && !databaseUrl.startsWith('file:'))
  ) {
    throw new Error(
      `Datasource URL does not match Prisma provider "${provider}".`
    );
  }

  console.log('\nStarting hard reset...');
  console.log(`Database: ${database.label}`);
  console.log(`Provider: ${provider}`);
  console.log(`Schema: ${database.schema}`);
  console.log(`Migrations: ${database.migrations}`);

  // 1. Reset actual database
  if (provider === 'postgresql') {
    resetPostgresSchema(
      prismaBin,
      configArgs,
      env,
      databaseUrl
    );
  } else {
    resetSqliteDatabase(database, databaseUrl);
  }

  // 2. Delete only selected database migrations
  console.log('\nDeleting existing migration history...');

  fs.rmSync(migrationsDir, {
    recursive: true,
    force: true,
  });

  fs.mkdirSync(migrationsDir, {
    recursive: true,
  });

  // 3. Create and apply new initial migration
  console.log('\nCreating fresh initial migration...');

  executePrisma(
    prismaBin,
    ['migrate', 'dev', '--name', 'init', ...configArgs],
    env
  );

  // 4. Generate Prisma Client
  console.log('\nGenerating Prisma Client...');

  executePrisma(
    prismaBin,
    ['generate', ...configArgs],
    env
  );

  // 5. Run configured seed only if the seed file exists
  const seedFile = getSeedFile(database);

  if (seedFile) {
    console.log(`\nRunning database seed file: ${seedFile} ...`);

    executePrisma(
      prismaBin,
      ['db', 'seed', ...configArgs],
      env
    );
  } else {
    console.log(
      `\nSkipping seed: No seed file found for ${database.label}.`
    );
  }

  console.log('\n========================================');
  console.log('HARD RESET COMPLETED SUCCESSFULLY');
  console.log(`Database: ${database.label}`);
  console.log(`Environment: ${env.NODE_ENV}`);
  console.log('========================================\n');
}

function getSelectedDatabases(databaseKey) {
  if (databaseKey === 'all') {
    return Object.entries(databases)
      .filter(([key]) => key !== 'all')
      .map(([key, database]) => ({
        key,
        database,
      }));
  }

  return [{
    key: databaseKey,
    database: databases[databaseKey],
  }];
}

function getSeedFile(database) {
  const seedMatch = fs.readFileSync(
    path.resolve(projectRoot, database.config),
    'utf8'
  ).match(/seed:\s*['"`](.*?)['"`]/);

  if (!seedMatch) {
    return null;
  }

  // Extract seed file path from the configured command
  const seedPathMatch = seedMatch[1].match(
    /(?:^|\s)(?:\.\/)?(prisma\/[^ "'`]+\.ts)/
  );

  if (!seedPathMatch) {
    return null;
  }

  const seedFile = path.resolve(
    projectRoot,
    seedPathMatch[1]
  );

  return fs.existsSync(seedFile) ? seedFile : null;
}

function validateDatabaseEnvironment(database, env) {
  const missingKeys = database.urlKeys.filter(
    key => !env[key]?.trim()
  );

  // Allow fallback URLs for local databases
  if (missingKeys.length && !database.fallbackUrl) {
    throw new Error(
      `Missing database environment variable(s) for ${database.label}: ${missingKeys.join(', ')}`
    );
  }

  return missingKeys;
}

async function main() {
  try {
    // 1. Select Node environment
    const nodeEnv = await select({
      message: 'Choose Node environment:',
      choices: Object.entries(nodeEnvironments).map(
        ([value, env]) => ({
          name: env.label,
          value,
        })
      ),
    });

    // 2. Select database
    const databaseKey = await select({
      message: 'Choose database:',
      choices: Object.entries(databases).map(
        ([value, db]) => ({
          name: db.label,
          value,
        })
      ),
    });

    // 3. Select Prisma operation
    const operation = await select({
      message: 'Choose Prisma operation:',
      choices: Object.keys(operations).map(value => ({
        name: value === 'hard-reset'
          ? 'HARD RESET (Delete everything and recreate)'
          : value,
        value,
      })),
    });

    const selectedEnvironment = nodeEnvironments[nodeEnv];
    const selectedDatabase = databases[databaseKey];

    // 4. Production safety
    if (
      nodeEnv === 'production' &&
      productionBlockedOperations.includes(operation)
    ) {
      throw new Error(
        `"${operation}" is not allowed in production.`
      );
    }

    // 5. Validate environment file
    const envFile = path.resolve(
      projectRoot,
      selectedEnvironment.envFile
    );

    if (!fs.existsSync(envFile)) {
      throw new Error(`Environment file not found: ${envFile}`);
    }

    // 6. Validate selected Prisma configurations
    const selectedDatabases = getSelectedDatabases(databaseKey);

    for (const { database } of selectedDatabases) {
      const configFile = path.resolve(
        projectRoot,
        database.config
      );

      if (!fs.existsSync(configFile)) {
        throw new Error(
          `Prisma config file not found: ${configFile}`
        );
      }
    }

    // 7. Load selected environment
    const envConfig = dotenv.parse(
      fs.readFileSync(envFile)
    );

    const env = {
      ...process.env,
      ...envConfig,
      NODE_ENV: nodeEnv,
    };

    // 8. Resolve Prisma executable
    const prismaBin = getPrismaBin();

    // 9. Display execution details
    console.log('\n---------------------------------------------');
    console.log(`NODE ENVIRONMENT: ${nodeEnv}`);
    console.log(`ENV FILE:         ${selectedEnvironment.envFile}`);
    console.log(`DATABASE:         ${selectedDatabase.label}`);
    console.log(`OPERATION:        ${operation}`);
    console.log('---------------------------------------------\n');
 
    // 10. Hard reset confirmation
    if (operation === 'hard-reset') {
      console.log('WARNING: THIS OPERATION IS DESTRUCTIVE.');
      console.log('All selected database data will be deleted.');
      console.log('Existing migration files will be deleted and migration file will be reinitialized.\n');

      const expectedConfirmation = databaseKey === 'all'
        ? 'RESET ALL'
        : `RESET ${databaseKey}`;

      const confirmation = await input({
        message: `Type '${expectedConfirmation}' to continue:`,
        validate: value =>
          value === expectedConfirmation ||
          `Please type '${expectedConfirmation}' exactly.`,
      });

      if (confirmation !== expectedConfirmation) {
        console.log('\nHard reset cancelled.');
        return;
      }
    }

    // 11. Resolve database URLs and execute operations sequentially.
    // Continue to next DB on single-DB failure so "all" doesn't stop early.
    const failures = [];
    const successes = [];

    for (const { database } of selectedDatabases) {
      console.log('\n---------------------------------------------');
      console.log(`DATABASE: ${database.label}`);
      console.log('---------------------------------------------\n');

      try {
        // Resolve database URL using urlKeys first, then fallback
        const databaseConnection = getDatabaseUrl(database, env);

        if (!databaseConnection) {
          console.warn(
            `Skipping ${database.label}: No database URL found in urlKeys or fallback URL.`
          );
          failures.push({ label: database.label, error: 'No database URL found in urlKeys or fallback URL' });
          continue;
        }

        const {
          url: databaseUrl,
          source,
          key,
        } = databaseConnection;

        if (source === 'urlKey') {
          console.log(
            `Using database URL from environment variable: ${key}`
          );
        } else {
          console.log(
            `Using fallback database URL for ${database.label}.`
          );
        }

        const configArgs = [
          '--config',
          database.config,
        ];

        // Execute hard reset
        if (operation === 'hard-reset') {
          await hardReset({
            prismaBin,
            database,
            configArgs,
            env: {
              ...env,
              [database.urlEnvKey]: databaseUrl,
            },
          });
        } else {
          // Execute normal Prisma operation
          const prismaArgs = [
            ...operations[operation],
            ...configArgs,
          ];

          console.log(`COMMAND: prisma ${prismaArgs.join(' ')}`);

          executePrisma(
            prismaBin,
            prismaArgs,
            {
              ...env,
              [database.urlEnvKey]: databaseUrl,
            }
          );
        }

        console.log(
          `\n${database.label} operation completed successfully.`
        );
        successes.push(database.label);
      } catch (error) {
        const message = error?.message || String(error);
        console.error(`\n${database.label} operation failed: ${message}`);
        failures.push({ label: database.label, error: message });
        // continue to next DB
      }
    }

    console.log('\n=============================================');
    if (failures.length > 0) {
      console.log('DATABASE OPERATION COMPLETED WITH ERRORS');
      if (successes.length) console.log(`Succeeded: ${successes.join(', ')}`);
      console.log(`Failed: ${failures.map((f) => f.label).join(', ')}`);
      console.log('=============================================\n');
      process.exitCode = 1;
    } else {
      console.log('DATABASE OPERATION COMPLETED SUCCESSFULLY');
      console.log('=============================================\n');
      process.exitCode = 0;
    }

  } catch (error) {
    if (error.name === 'ExitPromptError') {
      console.log('\nOperation cancelled.');
      process.exitCode = 0;
      return;
    }

    console.error('\nDatabase operation failed:', error.message);
    process.exitCode = 1;
  }
}

main();
