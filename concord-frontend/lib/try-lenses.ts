/**
 * The short list of places a new person is pointed at: the landing's
 * "Try these" and the calm first-time hub share it.
 */
export const TRY_LENSES: ReadonlyArray<{ name: string; href: string; blurb: string }> = [
  { name: 'Chat', href: '/lenses/chat', blurb: 'Ask Concord anything.' },
  { name: 'Music', href: '/lenses/music', blurb: 'Start a track, or listen to one.' },
  { name: 'Art', href: '/lenses/art', blurb: 'Make or show a picture.' },
  { name: 'Podcast', href: '/lenses/podcast', blurb: 'Start a show.' },
  { name: 'Paper', href: '/lenses/paper', blurb: 'Write something and keep it.' },
  { name: 'ConKay', href: '/lenses/conkay', blurb: 'Describe what you want to build.' },
  { name: 'Code', href: '/lenses/code', blurb: 'Write a change and see it run.' },
  { name: 'Marketplace', href: '/lenses/marketplace', blurb: "Look at what's for sale (selling isn't on yet)." },
];
