// Database screenshots against the real server (see _lens-shots.ts).
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'database',
  route: '/lenses/database',
  landmark: { role: 'navigation', name: /Database rooms/ },
});
