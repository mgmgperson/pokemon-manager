import type { ReignDraft } from './title-history.types';
import { isTitleDate } from './title-history.validation';

/** Recover years from older exported/browser drafts without inventing exact dates. */
export function reignYears(reign: ReignDraft): { starts_year?: number; ends_year?: number } {
  const source = /:\s*(\d{4})(?:\s*[-–]\s*(\d{4}|present))?\s*$/i.exec(reign.source_ref ?? '');
  const start = reign.starts_year ?? (source ? Number(source[1]) : undefined);
  const end =
    reign.ends_year ??
    (source && !/^present$/i.test(source[2] ?? '') ? Number(source[2] ?? source[1]) : undefined);
  return {
    ...(start !== undefined ? { starts_year: start } : {}),
    ...(end !== undefined ? { ends_year: end } : {}),
  };
}

export function reignPresence(
  reign: ReignDraft,
  date: string,
): 'exact' | 'year-range' | 'ambiguous' | null {
  const years = reignYears(reign),
    year = Number(date.slice(0, 4));
  const exactStart = isTitleDate(reign.starts_on),
    exactEnd = reign.ends_on !== null && isTitleDate(reign.ends_on);
  if (!exactStart && years.starts_year === undefined) return null;
  if (exactStart ? reign.starts_on > date : years.starts_year! > year) return null;
  if (
    exactEnd
      ? reign.ends_on! <= date
      : reign.ends_on !== null && (years.ends_year === undefined || years.ends_year < year)
  )
    return null;
  if (
    (!exactStart && year === years.starts_year) ||
    (!exactEnd && reign.ends_on !== null && year === years.ends_year)
  )
    return 'ambiguous';
  return exactStart && (exactEnd || reign.ends_on === null) ? 'exact' : 'year-range';
}
