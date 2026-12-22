/**
 * The short list of places a new person is pointed at: the landing's
 * "Try these" and the hub's featured worlds share it. Each entry points at a
 * registry lens (lensId); the hub reads that lens's identity (art, mood).
 */
export interface TryLens {
  name: string;
  href: string;
  lensId: string;
  /** Short line used on the landing. */
  blurb: string;
}

export const TRY_LENSES: ReadonlyArray<TryLens> = [
  { name: 'Chat', href: '/lenses/chat', lensId: 'chat', blurb: 'Ask Concord anything.' },
  { name: 'Music', href: '/lenses/music', lensId: 'music', blurb: 'Start a track, or listen to one.' },
  { name: 'Art', href: '/lenses/art', lensId: 'art', blurb: 'Make or show a picture.' },
  { name: 'Podcast', href: '/lenses/podcast', lensId: 'podcast', blurb: 'Start a show.' },
  { name: 'Research', href: '/lenses/research', lensId: 'research', blurb: 'Find a source and check it’s real.' },
  { name: 'ConKay', href: '/lenses/conkay', lensId: 'conkay', blurb: 'Describe what you want to build.' },
  { name: 'Code', href: '/lenses/code', lensId: 'code', blurb: 'Write a change and see it run.' },
  { name: 'Marketplace', href: '/lenses/marketplace', lensId: 'marketplace', blurb: "Look at what's for sale (selling isn't on yet)." },
];
