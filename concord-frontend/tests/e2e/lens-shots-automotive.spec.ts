// Automotive screenshots against the real server (see _lens-shots.ts).
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'automotive',
  route: '/lenses/automotive',
  landmark: { role: 'navigation', name: /Automotive rooms/ },
});
