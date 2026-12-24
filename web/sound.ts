import type { HiveEvent } from '../src/shared/contracts.ts';

/** Small bells, made on the spot. Off until the owner turns them on. No recordings are used. */
let context: AudioContext | null = null;
let last = 0;
const NOTES = [523.25, 587.33, 659.25, 783.99, 880, 1046.5];

function bell(frequency: number, at: number, volume = 0.05): void {
  const c = context!;
  const o = c.createOscillator(); const g = c.createGain();
  o.type = 'sine'; o.frequency.value = frequency;
  g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(volume, at + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, at + 1.1);
  o.connect(g).connect(c.destination);
  o.start(at); o.stop(at + 1.2);
}
export function chime(events: HiveEvent[]): void {
  context ??= new AudioContext();
  if (context.state === 'suspended') void context.resume();
  const now = context.currentTime;
  for (const e of events) {
    if (e.type === 'mission.completed') { [0, 2, 3, 5].forEach((n, i) => bell(NOTES[n]!, now + i * 0.13, 0.06)); return; }
    if (e.type === 'task.succeeded' && now - last > 0.35) { last = now; bell(NOTES[e.seq % 5]!, now); }
    if (e.type === 'task.awaiting_approval') { bell(NOTES[3]!, now); bell(NOTES[1]!, now + 0.18); }
  }
}
