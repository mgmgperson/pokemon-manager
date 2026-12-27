import { existsSync } from 'fs';
import { mkdir, writeFile } from 'fs/promises';
import { resolve } from 'path';
import { parseArgs } from 'util';
import { z } from 'zod';
import { addSaveSlot } from '../modules/save-management/saves/save.service';
import { runTrial } from '../modules/simulation/trial/trial';

// Plays a copy of a save to a date. The copy joins the app's save list, where it can be opened or deleted.
const USAGE = 'Usage: npm run trial -- 2037-10-31 [--database <save.sqlite>]';
const DATABASE_FOLDER = resolve(__dirname, '../../../database');

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { database: { type: 'string', default: resolve(DATABASE_FOLDER, 'db.sqlite') } },
  });
  const until = z.iso.date().safeParse(positionals[0]);
  if (!until.success) throw new Error(USAGE);
  const code = `trial_${Date.now()}`;
  await mkdir(resolve(DATABASE_FOLDER, 'trials'), { recursive: true });
  const copy = resolve(DATABASE_FOLDER, 'trials', `${code}.sqlite`);
  const name = `Trial to ${until.data}`;
  let report: string;
  try {
    report = await runTrial({
      source: resolve(values.database),
      copy,
      until: until.data,
      onDay: (date) => {
        if (date.endsWith('-01')) process.stderr.write(`${date}\n`);
      },
    });
  } finally {
    // Also when the report fails, so a long run is never lost.
    if (existsSync(copy)) await addSaveSlot({ code, name, path: `../database/trials/${code}.sqlite` });
  }
  const reportPath = copy.replace('.sqlite', '.md');
  await writeFile(reportPath, report);
  process.stdout.write(`${report}\nReport: ${reportPath}\nOpen it in the app as "${name}".\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
