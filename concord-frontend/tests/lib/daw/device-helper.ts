import { newDevice } from '@/components/studio/daw/DevicePanel';
import type { ChannelNodes } from '@/lib/daw/graph';

/** A filter on a track, with its cutoff's automation path and a way to read the live knob. */
export function addTrackDevice(channel: () => ChannelNodes) {
  const fx = { ...newDevice('filter'), id: 'fx1' };
  const rest = Number(fx.params.frequency);
  return { chain: [fx], path: 'fx:fx1:frequency', rest, read: () => (channel().chain.autoParam('fx1', 'frequency')!.targets[0].param as AudioParam).value };
}
