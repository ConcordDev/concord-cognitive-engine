// Emergency Services screenshots against the real server (see _lens-shots.ts).
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'emergency-services',
  route: '/lenses/emergency-services',
  landmark: { role: 'navigation', name: /Public Safety rooms/ },
});
