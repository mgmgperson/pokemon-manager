import { isTitleDate } from '../title-history/title-history.validation';

export function validHistoryDate(value: string): boolean {
  return isTitleDate(value) || /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export function winTiming(value: string, date: string): 'known' | 'same-month' | null {
  if (!validHistoryDate(value)) return null;
  if (value.length === 10) return value <= date ? 'known' : null;
  const month = date.slice(0, 7);
  if (value > month) return null;
  return value === month ? 'same-month' : 'known';
}
