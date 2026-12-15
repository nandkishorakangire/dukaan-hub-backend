const fs = require("fs");
const path = require("path");

const DEVELOPMENT_ENV_CANDIDATES = [
  ".env.development.local",
  ".env.development",
  ".env.local",
  ".env",
];

const PRODUCTION_ENV_CANDIDATES = [
  ".env.production.local",
  ".env.production",
  ".env.local",
  ".env",
];

/**
 * Preferred env file resolution:
 * - An explicit file (e.g. passed via `-e <file>`) always wins, including
 *   production files when specified.
 * - NODE_ENV=production selects the production candidate list.
 * - Otherwise prefer local development files:
 *   .env.development.local -> .env.development -> .env.local -> .env
 */
function resolveEnvFile(explicitEnvFile) {
  if (explicitEnvFile) return explicitEnvFile;

  const candidates =
    process.env.NODE_ENV === "production"
      ? PRODUCTION_ENV_CANDIDATES
      : DEVELOPMENT_ENV_CANDIDATES;

  for (const candidate of candidates) {
    if (fs.existsSync(path.resolve(candidate))) return candidate;
  }

  return candidates[1] ?? candidates[0];
}

module.exports = {
  DEVELOPMENT_ENV_CANDIDATES,
  PRODUCTION_ENV_CANDIDATES,
  resolveEnvFile,
};
