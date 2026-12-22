/** Age in whole years from a YYYY-MM-DD date of birth, or "" when it can't be read. Under a year shows months. */
export function ageLabel(dob: string | null | undefined, now: Date = new Date()): string {
  if (!dob) return '';
  const d = new Date(`${String(dob).slice(0, 10)}T00:00:00`);
  if (isNaN(d.getTime()) || d.getTime() > now.getTime()) return '';
  let years = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) years--;
  if (years >= 1) return `${years} y`;
  let months = (now.getFullYear() - d.getFullYear()) * 12 + now.getMonth() - d.getMonth();
  if (now.getDate() < d.getDate()) months--;
  return `${Math.max(0, months)} mo`;
}

/** The word shown for the sex field. "U" means nobody said, so it reads Unknown. */
export function sexLabel(sex: string | null | undefined): string {
  switch (String(sex || '').toUpperCase()) {
    case 'F': return 'Female';
    case 'M': return 'Male';
    case 'O': case 'X': return 'Other';
    default: return 'Unknown';
  }
}

/** "Last, First" for Clinic patients; just the name for household people who have no last name. */
export function chartName(p: { firstName: string; lastName?: string }): string {
  return p.lastName ? `${p.lastName}, ${p.firstName}` : p.firstName;
}
