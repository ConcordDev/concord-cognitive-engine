import { redirect } from 'next/navigation';

// Cooking now lives inside Food (docs/lens-dossiers/food.md). Food offers to bring a
// person's old Cooking recipes and pantry across (food.cooking-import) the first time
// they open it; photo import and USDA nutrition moved with them.
export default function CookingRedirect() {
  redirect('/lenses/food');
}
