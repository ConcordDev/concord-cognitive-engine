// Docs screenshots against the real server (see _lens-shots.ts).
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'docs',
  route: '/lenses/docs',
  landmark: { role: 'navigation', name: /Docs rooms/ },
});
