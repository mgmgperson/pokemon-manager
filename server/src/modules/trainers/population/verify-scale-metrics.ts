import { writeFileSync } from 'fs';
import { performance } from 'perf_hooks';
import { getHeapStatistics } from 'v8';

const output = process.env.POKEMON_SCALE_METRICS;
if (!output || !/^\/private\/tmp\/pokemon-worldwide-scale\.[A-Za-z0-9]+\/[a-z0-9-]+\.metrics\.json$/.test(output)) {
  throw new Error('Scale measurements require an explicit disposable metrics path');
}
const started = performance.now();
process.once('exit', (exitCode: number) => {
  writeFileSync(output, `${JSON.stringify({ exitCode, seconds: (performance.now() - started) / 1000,
    peakRssBytes: process.resourceUsage().maxRSS * 1024, heapLimitBytes: getHeapStatistics().heap_size_limit,
    node: process.version, platform: process.platform }, null, 2)}\n`, { flag: 'wx' });
});
