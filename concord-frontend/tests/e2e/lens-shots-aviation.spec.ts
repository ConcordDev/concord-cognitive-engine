// Aviation screenshots against the real server (see _lens-shots.ts).
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'aviation',
  route: '/lenses/aviation',
  landmark: { role: 'navigation', name: /Aviation rooms/ },
});
