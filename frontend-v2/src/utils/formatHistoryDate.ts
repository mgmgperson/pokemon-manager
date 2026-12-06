/** Authored civil dates may have only year/month precision; never invent a day. */
export function formatHistoryDate(value: string | null | undefined): string {
  if (!value) return 'Unknown';
  if (/^\d{4}$/.test(value)) return `${value} (year only)`;
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    return new Date(`${value}-01T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) + ' (month only)';
  }
  const day = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return 'Unknown';
  const date = new Date(`${day}T12:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return 'Unknown';
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
}
