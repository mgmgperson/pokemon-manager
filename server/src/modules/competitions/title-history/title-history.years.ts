import { isTitleDate, type ReignDraft } from './title-history.validation';

const SOURCE_YEARS = /:\s*(\d{4})(?:\s*[-–]\s*(\d{4}|present))?\s*$/i;

const exactYear = (date: string | null): number | undefined =>
  date !== null && isTitleDate(date) ? Number(date.slice(0, 4)) : undefined;

/** The years a reign started and ended: from its exact dates, else its year fields, else its source note. */
export function reignYears(reign: ReignDraft): { starts_year?: number; ends_year?: number } {
  const source = SOURCE_YEARS.exec(reign.source_ref ?? '');
  const sourceEnd = source?.[2] ?? source?.[1];
  const start = exactYear(reign.starts_on) ?? reign.starts_year ?? (source ? Number(source[1]) : undefined);
  const end =
    exactYear(reign.ends_on) ??
    reign.ends_year ??
    (sourceEnd !== undefined && !/^present$/i.test(sourceEnd) ? Number(sourceEnd) : undefined);
  return {
    ...(start !== undefined ? { starts_year: start } : {}),
    ...(end !== undefined ? { ends_year: end } : {}),
  };
}

export type ReignPresence = 'exact' | 'year-range' | 'ambiguous';

/** Whether a possibly year-level reign covers the date, and how certainly. */
export function reignPresence(reign: ReignDraft, date: string): ReignPresence | null {
  const { starts_year: startYear, ends_year: endYear } = reignYears(reign);
  const year = Number(date.slice(0, 4));
  const ends = reign.ends_on;
  const exactStart = isTitleDate(reign.starts_on);
  const exactEnd = ends !== null && isTitleDate(ends);
  const notStarted = exactStart
    ? reign.starts_on > date
    : startYear === undefined || startYear > year;
  const ended = exactEnd
    ? ends <= date
    : ends !== null && (endYear === undefined || endYear < year);
  if (notStarted || ended) return null;
  if ((!exactStart && year === startYear) || (!exactEnd && ends !== null && year === endYear)) {
    return 'ambiguous';
  }
  return exactStart && (exactEnd || ends === null) ? 'exact' : 'year-range';
}
