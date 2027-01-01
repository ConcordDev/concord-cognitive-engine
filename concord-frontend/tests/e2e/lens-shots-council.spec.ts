// Council screenshots against the real server (see _lens-shots.ts).
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'council',
  route: '/lenses/council',
  landmark: { role: 'navigation', name: /Meeting Hall rooms/ },
});
