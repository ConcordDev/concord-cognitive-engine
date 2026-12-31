// App Maker screenshots against the real server (see _lens-shots.ts).
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'app-maker',
  route: '/lenses/app-maker',
  landmark: { role: 'navigation', name: /App Maker rooms/ },
});
