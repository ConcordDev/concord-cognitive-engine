/**
 * The apps shown first in the explorer: about twenty, grouped by what a person
 * wants to do, each with one plain line. Everything else is one search, or one
 * "Show every app", away. Every id is a registry lens (pinned by
 * tests/hub-explorer.test.tsx).
 */
export interface StarterGroup {
  label: string;
  apps: ReadonlyArray<{ id: string; line: string }>;
}

export const STARTER_GROUPS: ReadonlyArray<StarterGroup> = [
  {
    label: 'Make something',
    apps: [
      { id: 'creative-writing', line: 'Write a story, a poem or a script.' },
      { id: 'art', line: 'Draw and paint.' },
      { id: 'music', line: 'Listen, or start a track.' },
      { id: 'studio', line: 'Record and mix.' },
      { id: 'podcast', line: 'Start a show and publish episodes.' },
      { id: 'code', line: 'Write code and see it run.' },
      { id: 'conkay', line: 'Describe a part and model it in 3D.' },
    ],
  },
  {
    label: 'Get things done',
    apps: [
      { id: 'chat', line: 'Ask anything.' },
      { id: 'projects', line: 'Plan work and track it.' },
      { id: 'board', line: 'Keep your to-do list.' },
      { id: 'calendar', line: 'Schedule your days and share a booking link.' },
      { id: 'finance', line: 'See where your money goes.' },
    ],
  },
  {
    label: 'Learn',
    apps: [
      { id: 'research', line: 'Find papers and keep notes.' },
      { id: 'education', line: 'Take a course or teach one.' },
      { id: 'news', line: "Read today's headlines." },
    ],
  },
  {
    label: 'Life and people',
    apps: [
      { id: 'food', line: 'Save recipes and plan the week.' },
      { id: 'fitness', line: 'Log workouts.' },
      { id: 'mental-health', line: 'Check in with yourself and breathe.' },
      { id: 'social', line: 'Post, follow and talk.' },
      { id: 'world', line: 'Walk around a living 3D world.' },
    ],
  },
];
