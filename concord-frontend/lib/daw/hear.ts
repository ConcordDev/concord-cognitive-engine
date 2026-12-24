/** Play one stretch of loaded audio straight away, outside the song. One at a time. */
export interface Hearing { stop: () => void }

let now: Hearing | null = null;

export function stopHearing(): void { now?.stop(); now = null; }

export function hear(ctx: BaseAudioContext, pcm: { channels: Float32Array[]; sampleRate: number }, onEnd: () => void = () => {}): Hearing {
  stopHearing();
  const frames = pcm.channels[0]?.length || 0;
  if (!frames) { onEnd(); return { stop() { /* nothing to stop */ } }; }
  const buf = ctx.createBuffer(pcm.channels.length, frames, pcm.sampleRate);
  pcm.channels.forEach((c, i) => buf.getChannelData(i).set(c));
  const src = ctx.createBufferSource();
  const amp = ctx.createGain();
  src.buffer = buf;
  src.connect(amp).connect(ctx.destination);
  let ended = false;
  const end = () => { if (ended) return; ended = true; if (now === me) now = null; onEnd(); };
  src.onended = () => { src.disconnect(); amp.disconnect(); end(); };
  src.start();
  const me: Hearing = {
    stop() {
      if (ended) return;
      amp.gain.setTargetAtTime(0, ctx.currentTime, 0.008);
      try { src.stop(ctx.currentTime + 0.04); } catch { /* already stopped */ }
      end();
    },
  };
  now = me;
  return me;
}
