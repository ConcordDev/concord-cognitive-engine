// The move checklist: a template that turns one move date into dated items. Renters and owners
// both move; the lists differ where the law and the paperwork differ. Nothing here knows about
// any one landlord, utility or city, so utilities are named as kinds ("electricity"), not companies.
export type Tenure = 'renting' | 'owning';
export interface MoveItem { title: string; date: string; note: string }

interface Step { daysBefore: number; title: string; note: string; only?: Tenure }

const STEPS: Step[] = [
  { daysBefore: 60, only: 'renting', title: 'Give notice to your landlord', note: 'Check your lease for how many days of notice it needs and whether it must be in writing.' },
  { daysBefore: 60, only: 'owning', title: 'Book movers and a truck', note: 'Get at least two quotes. Ask what happens to the price if the move runs late.' },
  { daysBefore: 45, title: 'Start sorting: keep, sell, give away', note: 'Less to move is less to pay for.' },
  { daysBefore: 30, title: 'Set up electricity at the new place', note: 'Ask for a start date that matches your key date, and a stop date for the old place.' },
  { daysBefore: 30, title: 'Set up gas and water at the new place', note: 'Some come with the building. Ask the landlord or the seller which ones you pay for.' },
  { daysBefore: 21, title: 'Set up internet at the new place', note: 'Installs can take two weeks. Book it early.' },
  { daysBefore: 14, title: 'Change your address', note: 'Post office forwarding, your bank, your employer, your insurer, your doctor and school.' },
  { daysBefore: 14, title: 'Book parking or lift time at both buildings', note: 'If either building has a lift or a loading bay.' },
  { daysBefore: 7, title: 'Pack a first-night box', note: 'Bedding, toiletries, chargers, a kettle, tools, any medicine.' },
  { daysBefore: 3, title: 'Defrost the freezer and empty the fridge', note: '' },
  { daysBefore: 1, title: 'Confirm movers and keys', note: 'Who has the keys, what time, and where to park.' },
  { daysBefore: 0, only: 'renting', title: 'Walk the old place and take photos', note: 'Photos of every room for the deposit. Return all keys.' },
  { daysBefore: 0, title: 'Read the meters at both places', note: 'Photograph electricity, gas and water meters so the last bill is fair.' },
  { daysBefore: -7, only: 'renting', title: 'Ask for your deposit back', note: 'Your lease or local rules say how long the landlord has to return it.' },
  { daysBefore: -7, only: 'owning', title: 'Update your home insurance', note: 'Move the policy to the new address and cancel the old one.' },
];

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function buildMoveChecklist(moveDate: string, tenure: Tenure): MoveItem[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(moveDate)) return [];
  return STEPS.filter((s) => !s.only || s.only === tenure)
    .map((s) => ({ title: s.title, date: addDays(moveDate, -s.daysBefore), note: s.note }))
    .sort((a, b) => a.date.localeCompare(b.date));
}
