// Defense screenshots against the real server (see _lens-shots.ts).
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'defense',
  route: '/lenses/defense',
  landmark: { role: 'navigation', name: /Defense rooms/ },
});
