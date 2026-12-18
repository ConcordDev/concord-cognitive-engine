/**
 * The clock's thunk: a short low thump plus a click, made with Web Audio.
 * Off until the person turns it on (saved on this device); only ever called
 * after the server has confirmed a punch.
 */
const KEY = 'pc-sound';

export function soundOn(): boolean {
  try { return typeof window !== 'undefined' && window.localStorage.getItem(KEY) === '1'; } catch { return false; }
}
export function setSound(on: boolean): void {
  try { window.localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* storage blocked: stays off */ }
}

export function playThunk(): void {
  if (!soundOn() || typeof window === 'undefined') return;
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const t = ctx.currentTime;
    const thump = ctx.createOscillator();
    const g = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(120, t);
    thump.frequency.exponentialRampToValueAtTime(48, t + 0.14);
    g.gain.setValueAtTime(0.7, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    thump.connect(g).connect(ctx.destination);
    thump.start(t); thump.stop(t + 0.22);
    const len = Math.floor(ctx.sampleRate * 0.04);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const click = ctx.createBufferSource();
    const cg = ctx.createGain();
    cg.gain.value = 0.35;
    click.buffer = buf;
    click.connect(cg).connect(ctx.destination);
    click.start(t);
    window.setTimeout(() => void ctx.close(), 400);
  } catch { /* no audio: silent */ }
}
