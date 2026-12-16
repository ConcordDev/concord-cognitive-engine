// Fixture: a cart total that forgets quantity (the bug the planner should ticket).
export function cartTotal(items) {
  return items.reduce((sum, item) => sum + item.price, 0);
}
