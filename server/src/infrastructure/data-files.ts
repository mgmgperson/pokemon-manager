import { readFileSync } from 'fs';
import { resolve } from 'path';
import Decimal from 'decimal.js';

/** Repository-owned static data; the same folder from `src/` (ts-node) and `dist/` (build). */
const DATA_DIRECTORY = resolve(__dirname, '../../data');

/**
 * Reads a JSON file from `server/data/`. The caller's declared type is trusted: these
 * files are generated from, and were checked equal to, the former TypeScript literals.
 */
export function readDataFile<T>(name: string): T {
  return JSON.parse(readFileSync(resolve(DATA_DIRECTORY, name), 'utf8')) as T;
}

/** Rebuilds a two-level table of decimal strings (JSON has no decimal type). */
export function decimalTable<Row extends PropertyKey, Column extends PropertyKey>(
  table: Record<string, Record<string, string>>,
): Record<Row, Record<Column, Decimal>> {
  return Object.fromEntries(
    Object.entries(table).map(([row, columns]) => [
      row,
      Object.fromEntries(
        Object.entries(columns).map(([column, value]) => [column, new Decimal(value)]),
      ),
    ]),
  ) as Record<Row, Record<Column, Decimal>>;
}
