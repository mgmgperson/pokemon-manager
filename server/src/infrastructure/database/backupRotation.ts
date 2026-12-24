import { readdir, rm, stat } from 'fs/promises';
import { join } from 'path';

/**
 * Deletes all but the newest `keep` backups in the folder whose names start with `prefix`
 * and end in `.sqlite`, newest by modification time, along with the `.json` files saved under
 * a deleted backup's name. Other files are never touched.
 */
export async function keepNewestBackups(directory: string, prefix: string, keep: number): Promise<string[]> {
  const files = await readdir(directory);
  const names = files.filter((name) => name.startsWith(prefix) && name.endsWith('.sqlite'));
  const dated = await Promise.all(
    names.map(async (name) => ({ name, modified: (await stat(join(directory, name))).mtimeMs })),
  );
  const removed = dated
    .toSorted((a, b) => b.modified - a.modified)
    .slice(keep)
    .map((entry) => entry.name);
  const companions = removed.flatMap((backup) => {
    const stem = backup.slice(0, -'sqlite'.length);
    return files.filter((name) => name.startsWith(stem) && name.endsWith('.json'));
  });
  await Promise.all([...removed, ...companions].map((name) => rm(join(directory, name))));
  return removed;
}
