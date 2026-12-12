import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * apps/api/.env, resolved from this file (src/config or dist/config), not from the working directory.
 */
export const API_ENV_FILE = resolve(import.meta.dirname, '../../.env');
/** Repo-root .env, written for Docker Compose (for example ML_SERVICE_URL=http://ml:8000). */
export const ROOT_ENV_FILE = resolve(import.meta.dirname, '../../../../.env');

/**
 * Loads an env file into process.env. Variables already set in the environment (Docker
 * Compose, the e2e setup, the shell) win: process.loadEnvFile does not override them.
 * Returns whether the file existed.
 */
export function loadApiEnvFile(file: string = API_ENV_FILE): boolean {
  if (!existsSync(file)) return false;
  process.loadEnvFile(file);
  return true;
}

// Prisma Client loads a .env file into process.env as soon as it is imported, and the
// generated client can point at the repo-root .env. That ran before ConfigModule, which
// never overrides a variable that is already set, so a host-run API called the
// Docker-only http://ml:8000 and failed with ENOTFOUND. Loading apps/api/.env here, before
// any module imports Prisma, gives it precedence.
loadApiEnvFile();
