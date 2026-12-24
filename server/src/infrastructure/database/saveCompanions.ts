import { readdir } from 'fs/promises';
import { dirname, join } from 'path';

/** The folder beside a save holding JSON files that belong to it, named `<save key>.….json`. */
export const companionFolder = (savePath: string): string => join(dirname(savePath), 'title-history-drafts');

export interface SaveCompanion {
  path: string;
  /** What follows the save key in the file name, such as `.json` or `.rankings.json`. */
  suffix: string;
}

/** Every file that belongs to the save; none when it has no folder yet. */
export async function saveCompanions(savePath: string, saveKey: string): Promise<SaveCompanion[]> {
  const folder = companionFolder(savePath);
  const names = await readdir(folder).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  });
  return names
    .filter((name) => name.startsWith(`${saveKey}.`) && name.endsWith('.json'))
    .map((name) => ({ path: join(folder, name), suffix: name.slice(saveKey.length) }));
}
