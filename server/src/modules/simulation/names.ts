/** SQL for a trainer's full name; some have no last name. */
export const trainerName = (alias: string): string => `trim(${alias}.fname || ' ' || COALESCE(${alias}.lname, ''))`;

/** The rounds as the author names them. */
export function stageName(type: string, participants: number | null): string {
  if (type === 'swiss') return 'Qualifying';
  if (type === 'group') return 'Groups';
  const late: Record<number, string | undefined> = { 8: 'Quarterfinals', 4: 'Semifinals', 2: 'Final' };
  return late[participants ?? 0] ?? `Round of ${participants ?? '?'}`;
}
