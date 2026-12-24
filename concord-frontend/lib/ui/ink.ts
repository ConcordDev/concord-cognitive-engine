/**
 * Classes for shared pieces that appear inside many apps, some dark and some
 * light. Everything is mixed from the text colour around it, so a shared box
 * is readable on ConKay's graphite and on Writing's paper without knowing
 * which one it is on. Fixed greys here (white text on see-through charcoal)
 * turned to mud on every light app.
 *
 * `currentColor` inside `color` means the inherited colour, so the tones below
 * lean toward their hue while keeping the surrounding contrast.
 */
export const INK = {
  /** A bordered panel. */
  box: 'border border-[color-mix(in_srgb,currentColor_24%,transparent)] bg-[color-mix(in_srgb,currentColor_4%,transparent)]',
  /** The small round well behind an icon. */
  well: 'bg-[color-mix(in_srgb,currentColor_9%,transparent)]',
  /** Supporting copy. */
  quiet: 'opacity-75',
  /** A second-level button. */
  button:
    'rounded-lg border border-[color-mix(in_srgb,currentColor_34%,transparent)] bg-[color-mix(in_srgb,currentColor_7%,transparent)] font-medium transition-colors duration-150 hover:bg-[color-mix(in_srgb,currentColor_14%,transparent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current disabled:cursor-not-allowed disabled:opacity-50',
  /** Text field, select or textarea. */
  field:
    'rounded-lg border border-[color-mix(in_srgb,currentColor_30%,transparent)] bg-[color-mix(in_srgb,currentColor_5%,transparent)] text-inherit placeholder:text-current placeholder:opacity-60 [&>option]:bg-white [&>option]:text-black',
  bad: 'text-[color-mix(in_srgb,currentColor_45%,#e11d48)]',
  warn: 'text-[color-mix(in_srgb,currentColor_45%,#d97706)]',
  info: 'text-[color-mix(in_srgb,currentColor_45%,#0891b2)]',
} as const;
