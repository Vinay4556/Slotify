/**
 * Backup and restore of the virtual database folder.
 *  - backup: copies every table file into a timestamped folder with a SHA-256 manifest.
 *  - restore: verifies the manifest, copies into a staging folder, runs the full integrity
 *    check on the staged data, and only then replaces the live files. Live data is never
 *    replaced by anything that fails verification.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { JsonStore } from '../store/jsonStore.js';
import { checkIntegrity } from '../store/integrity.js';
import { TABLE_NAMES, STORE_FORMAT_VERSION } from '../store/schema.js';
import { StoreError } from '../store/errors.js';

interface Manifest { created_at: string; format: number; files: Record<string, string> }

const sha = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');

export async function backupData(dataDir: string, backupRoot: string, now = new Date()): Promise<string> {
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const dest = path.join(backupRoot, `backup-${stamp}`);
  await fs.mkdir(dest, { recursive: true });
  const files: Record<string, string> = {};
  for (const name of TABLE_NAMES) {
    const buf = await fs.readFile(path.join(dataDir, `${name}.json`));
    await fs.writeFile(path.join(dest, `${name}.json`), buf);
    files[`${name}.json`] = sha(buf);
  }
  const manifest: Manifest = { created_at: now.toISOString(), format: STORE_FORMAT_VERSION, files };
  await fs.writeFile(path.join(dest, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return dest;
}

export async function restoreData(backupDir: string, dataDir: string): Promise<void> {
  const manifest: Manifest = JSON.parse(await fs.readFile(path.join(backupDir, 'manifest.json'), 'utf8'));
  if (manifest.format !== STORE_FORMAT_VERSION) {
    throw new StoreError('CORRUPT_FILE', `backup format ${manifest.format} is not supported`);
  }
  const staging = `${dataDir}.restore-${process.pid}-${Date.now()}`;
  await fs.mkdir(staging, { recursive: true });
  try {
    for (const name of TABLE_NAMES) {
      const buf = await fs.readFile(path.join(backupDir, `${name}.json`));
      if (manifest.files[`${name}.json`] !== sha(buf)) {
        throw new StoreError('CORRUPT_FILE', `${name}.json does not match the backup manifest`);
      }
      await fs.writeFile(path.join(staging, `${name}.json`), buf);
    }
    const problems = await checkIntegrity(new JsonStore(staging));
    if (problems.length) {
      throw new StoreError('CORRUPT_FILE', `backup failed the integrity check (${problems.length} problem(s))`,
        { problems: problems.slice(0, 20) });
    }
    await fs.mkdir(dataDir, { recursive: true });
    for (const name of TABLE_NAMES) {
      await fs.copyFile(path.join(staging, `${name}.json`), path.join(dataDir, `${name}.json`));
    }
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}
