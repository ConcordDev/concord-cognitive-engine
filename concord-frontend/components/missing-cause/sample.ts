/** A made-up table to try it with, and always labelled as one. Glue cures for a while, and nobody wrote down that damp days made it weaker. */
export function sampleTable() {
  let s = 11;
  const next = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const about = () => next() + next() + next() - 1.5;
  const rows = Array.from({ length: 48 }, (_, i) => {
    const hours = 4 + Math.round(next() * 40) / 2, humidity = Math.round(52 + 16 * about()), clamp = 40 + Math.round(next() * 20);
    return { joint: i + 1, cure_hours: hours, clamp_force: clamp, room_humidity: humidity, strength: Math.round((58 + 1.9 * hours - 0.75 * humidity + 1.6 * about()) * 10) / 10 };
  });
  const columns = Object.keys(rows[0]);
  return [columns.join(','), ...rows.map((r) => Object.values(r).join(','))].join('\n');
}
export const SAMPLE_PICK = { result: 'strength', causes: ['cure_hours'] };
