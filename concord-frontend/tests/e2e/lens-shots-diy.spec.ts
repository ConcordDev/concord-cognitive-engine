// DIY screenshots against the real server (see _lens-shots.ts). DIY lives
// in Home's Workshop room, so the shots open it there.
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'diy',
  route: '/lenses/household?room=Workshop',
  landmark: { role: 'navigation', name: /DIY rooms/ },
});
