// The closet card's edit sends only the fields the member can correct.
// Wear count, last worn, and laundry stay off the body so a cost fix
// cannot reset the history those figures are computed from.

export interface ClosetEditForm {
  name: string;
  brand: string;
  color: string;
  category: string;
  cost: string;
}

export type ClosetEditResult =
  | { ok: false; error: string }
  | { ok: true; input: { id: string; name: string; brand: string; color: string; category: string; cost?: number } };

// FIX-fashion-006: the wardrobe cost ceiling, // MAX_ITEM_COST in server/domains/fashion.js — the edit refuses above it
// before the value is ever sent, in the same words the panel shows.
export const CLOSET_COST_MAX = 1_000_000;

// FIX-fashion-006 completion (CB-1451): the item name's TITLE bound
// (200), refused here in the panel's words — the edit field's old
// maxLength cap truncated a long name silently at 200, so the server's
// checkTitle refusal never fired and the item saved under a cut name.
export const CLOSET_NAME_MAX = 200;

export function closetItemEditInput(id: string, form: ClosetEditForm): ClosetEditResult {
  const name = form.name.trim();
  if (!name) return { ok: false, error: 'Item name is required.' };
  if (name.length > CLOSET_NAME_MAX) return { ok: false, error: 'Name must be 200 characters or less.' };
  const input: ClosetEditResult & { ok: true } = {
    ok: true,
    input: {
      id,
      name,
      brand: form.brand.trim(),
      color: form.color.trim(),
      category: form.category,
    },
  };
  const costText = form.cost.trim();
  if (costText !== '') {
    const cost = Number(costText);
    if (!Number.isFinite(cost)) return { ok: false, error: 'Cost must be a number.' };
    if (cost < 0) return { ok: false, error: 'Cost cannot be negative.' };
    if (cost > CLOSET_COST_MAX) return { ok: false, error: 'Cost must be $1,000,000 or less.' };
    input.input.cost = cost;
  }
  return input;
}
