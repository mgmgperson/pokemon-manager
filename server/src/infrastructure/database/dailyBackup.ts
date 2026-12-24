import { existsSync } from 'fs';
import { copyFile, mkdir, rename, rm } from 'fs/promises';
import { basename, dirname, extname, join } from 'path';
import type sqlite3 from 'sqlite3';
import { keepNewestBackups } from './backupRotation';
import type { SaveCompanion } from './saveCompanions';
import { createVerifiedBackup } from './verifiedBackup';

const DAILY_BACKUPS_KEPT = 3;

function localDate(now: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * Backs the save up to its `backups` folder once per local day, as `<label>-<save>@<date>.sqlite`
 * with the save's companion files under the same name, keeping that save's newest few.
 * Returns the new backup, or null when today's already exists.
 */
export async function ensureDailyBackup(
  database: sqlite3.Database,
  savePath: string,
  label: string,
  companions: readonly SaveCompanion[],
  now = new Date(),
): Promise<string | null> {
  const folder = join(dirname(savePath), 'backups');
  // The `@` keeps saves apart whose names start alike, such as `db` and `db-copy`.
  const prefix = `${label}-${basename(savePath, extname(savePath))}@`;
  const stem = join(folder, `${prefix}${localDate(now)}`);
  const backup = `${stem}.sqlite`;
  if (existsSync(backup)) return null;
  await mkdir(folder, { recursive: true });
  // Renamed only once verified, so a failed copy never counts as today's backup.
  const partial = `${backup}.partial`;
  await rm(partial, { force: true });
  await createVerifiedBackup(database, partial);
  for (const { path, suffix } of companions) await copyFile(path, `${stem}${suffix}`);
  await rename(partial, backup);
  await keepNewestBackups(folder, prefix, DAILY_BACKUPS_KEPT);
  return backup;
}
