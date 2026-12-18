import { useEffect, useRef, type ReactNode } from 'react';

const SPEED = 24; // px per second while scrolling down
const PAUSE = 6000; // ms at the top and at the bottom

/**
 * On a TV nobody can scroll: when the content is taller than the space, it scrolls through
 * slowly by itself (pausing at the top and bottom). With `focus` (a CSS selector) and a matching
 * element, it keeps that element in view instead, e.g. the live service item.
 */
export function AutoScroll({ enabled, focus, children }: { enabled: boolean; focus?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;
    let raf = 0;
    let pos = el.scrollTop; // float position: scrollTop alone would round away slow steps
    let phase: 'top' | 'down' | 'bottom' | 'up' = 'top';
    let until = performance.now() + PAUSE;
    let last = performance.now();

    const step = (now: number) => {
      const dt = Math.min(0.25, (now - last) / 1000);
      last = now;
      const max = el.scrollHeight - el.clientHeight;
      const target = focus ? (el.querySelector(focus) as HTMLElement | null) : null;
      if (max <= 1) {
        pos = 0;
        phase = 'top';
        until = now + PAUSE;
      } else if (target) {
        // Keep the focused element a quarter of the way down.
        const offset = target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
        const want = Math.max(0, Math.min(max, offset - el.clientHeight * 0.25));
        pos += (want - pos) * Math.min(1, dt * 3);
        phase = 'top';
        until = now + PAUSE;
      } else if (phase === 'top') {
        if (now > until) phase = 'down';
      } else if (phase === 'down') {
        pos = Math.min(max, pos + SPEED * dt);
        if (pos >= max) { phase = 'bottom'; until = now + PAUSE; }
      } else if (phase === 'bottom') {
        if (now > until) phase = 'up';
      } else {
        pos = Math.max(0, pos - SPEED * 8 * dt);
        if (pos <= 0) { phase = 'top'; until = now + PAUSE; }
      }
      el.scrollTop = pos;
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [enabled, focus]);

  return <div ref={ref} className={`autoscroll${enabled ? ' on' : ''}`}>{children}</div>;
}
