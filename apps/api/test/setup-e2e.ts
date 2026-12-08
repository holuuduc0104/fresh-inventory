import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const envTestPath = path.resolve(__dirname, '../.env.test');

if (fs.existsSync(envTestPath)) {
  for (const line of fs.readFileSync(envTestPath, 'utf-8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    const val = trimmed.slice(idx + 1).trim().replace(/^"|"$/g, '');
    // Do not override variables explicitly passed by the caller
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  throw new Error('E2E SAFETY GUARD: DATABASE_URL is not set.');
}

const dbName = new URL(dbUrl).pathname.replace(/^\//, '');
if (!dbName.endsWith('_test')) {
  throw new Error(
    `E2E SAFETY GUARD: Refusing to run e2e tests against non-test database "${dbName}". DATABASE_URL must target a database ending with "_test".`,
  );
}
