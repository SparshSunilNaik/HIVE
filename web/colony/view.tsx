import { useEffect, useRef } from 'preact/hooks';
import type { HiveEvent, Settings } from '../../src/shared/contracts.ts';
import type { World } from '../state.ts';
import { store, useStore, watch } from '../store.ts';
import { Stage, type Pick } from './stage.ts';

const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
/** The system setting always wins over the one in HIVE. */
export function appearance(s: Settings): Settings['appearance'] {
  const animation = reduced.matches ? 'off' : s.lowPower && s.appearance.animation === 'full' ? 'calm' : s.appearance.animation;
  return { ...s.appearance, animation };
}

export function Colony({ onPick, onStage, selected, dim, label, source }: {
  onPick: (p: Pick | null) => void; onStage?: (s: Stage | null) => void; selected: Pick | null; dim?: ((id: string) => boolean) | null; label: string;
  /** Where events come from. The live store by default; the replay brings its own. */
  source?: { world: World };
}) {
  const s = useStore();
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<Stage | null>(null);
  const pick = useRef(onPick);
  pick.current = onPick;

  useEffect(() => {
    const st = new Stage(canvas.current!, { onPick: (p) => pick.current(p) });
    stage.current = st;
    if (s.settings) st.settings = appearance(s.settings);
    // The bars above and below the village grow on small screens.
    const bars = source ? [] : [...canvas.current!.parentElement!.querySelectorAll<HTMLElement>('.hud, .tools')];
    const cover = () => { if (bars.length === 2) st.inset = { top: bars[0]!.offsetHeight, bottom: bars[1]!.offsetHeight }; st.refit(); };
    const size = new ResizeObserver(cover);
    for (const b of bars) size.observe(b);
    cover();
    st.snap(source?.world ?? store.world);
    onStage?.(st);
    if (!source) (window as any).hiveStage = st;
    const off = source ? null : watch((events: HiveEvent[] | null) => {
      // A flood of events is shown as its result, not acted out one by one.
      if (!events || events.length > 400 || document.hidden) st.snap(store.world);
      else for (const e of events) { if (/^(mission\.(created|deleted|planned|replanned)|agent\.renamed)$/.test(e.type)) st.update(store.world); st.show(e, store.world); }
    });
    const back = () => { if (!document.hidden && !source) st.snap(store.world); };
    document.addEventListener('visibilitychange', back);
    return () => { off?.(); size.disconnect(); document.removeEventListener('visibilitychange', back); st.destroy(); onStage?.(null); };
  }, []);

  const look = s.settings && JSON.stringify(appearance(s.settings));
  useEffect(() => { if (stage.current && look) { stage.current.settings = JSON.parse(look); stage.current.wake(); } }, [look]);
  useEffect(() => { const st = stage.current; if (!st) return; st.selected = selected; if (selected) st.focus(selected, window.innerWidth > 900 && !source ? 390 : 0); else st.unfocus(); st.wake(); }, [selected?.id]);
  useEffect(() => { const st = stage.current; if (st) { st.dim = dim ?? null; st.wake(); } }, [dim]);

  return <canvas ref={canvas} class="stage" tabIndex={0} role="application" aria-label={label} aria-describedby="stage-help" />;
}
