import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { API_ENV_FILE, loadApiEnvFile } from './load-env.js';

describe('loadApiEnvFile', () => {
  const keys = ['FI_TEST_ML_URL', 'FI_TEST_PRESET'];
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'fi-env-'));
    for (const k of keys) delete process.env[k];
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    for (const k of keys) delete process.env[k];
  });

  it('wins over a file loaded later, as Prisma Client loads the root .env after it', () => {
    const apiEnv = join(dir, 'api.env');
    const rootEnv = join(dir, 'root.env');
    writeFileSync(apiEnv, 'FI_TEST_ML_URL=http://127.0.0.1:8000\n');
    writeFileSync(rootEnv, 'FI_TEST_ML_URL=http://ml:8000\n');

    expect(loadApiEnvFile(apiEnv)).toBe(true);
    process.loadEnvFile(rootEnv); // does not override, like Prisma's dotenv load

    expect(process.env.FI_TEST_ML_URL).toBe('http://127.0.0.1:8000');
  });

  it('keeps variables that are already set in the environment', () => {
    const apiEnv = join(dir, 'api.env');
    writeFileSync(apiEnv, 'FI_TEST_PRESET=from-file\n');
    process.env.FI_TEST_PRESET = 'from-environment';

    loadApiEnvFile(apiEnv);

    expect(process.env.FI_TEST_PRESET).toBe('from-environment');
  });

  it('returns false when the file does not exist', () => {
    expect(loadApiEnvFile(join(dir, 'missing.env'))).toBe(false);
  });

  it('resolves apps/api/.env independently of the working directory', () => {
    expect(API_ENV_FILE).toBe(resolve(import.meta.dirname, '../../.env'));
  });

  it('is the first import of app.module.ts, so it runs before anything imports Prisma', () => {
    const source = readFileSync(resolve(import.meta.dirname, '../app.module.ts'), 'utf-8');
    const firstImport = source.split('\n').find((line) => line.startsWith('import '));
    expect(firstImport).toContain("from './config/load-env.js'");
  });
});
