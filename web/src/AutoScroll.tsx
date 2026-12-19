import { useEffect, useRef, type ReactNode } from 'react';

export type PageChange = 'roll' | 'glide' | 'fade';

const PAGE_TIME = 10_000; // glide/fade: ms each page stays still
const OVERLAP = 48; // glide/fade: px of the previous page kept in view after a page turn
const FADE_MS = 350; // fade: fade-out time before jumping to the next page
const ROLL_SPEED = 20; // roll: px per second
const ROLL_HOLD = 0.12; // roll: share of the cycle held still at the top and at the bottom

/**
 * On a TV nobody can scroll: when the content is taller than the space, it moves by itself.
 * `mode` is how:
 *   - 'roll': holds at the top, rolls slowly to the bottom, holds, rolls back up, like credits.
 *     It's one CSS animation that macOS runs on the graphics chip, so it stays smooth on older
 *     Macs (the page's code never moves it frame by frame).
 *   - 'glide': one page at a time, gliding to the next every 10 seconds.
 *   - 'fade': one page at a time, fading out and in.
 * With `focus` (a CSS selector) and a matching element, it keeps that element in view instead
 * (e.g. the live service item or slide), moving only when it would leave the view.
 */
export function AutoScroll({ enabled, focus, mode = 'roll', children }: {
  enabled: boolean; focus?: string; mode?: PageChange; children: ReactNode;
}) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = outer.current;
    const content = inner.current;
    const reset = () => {
      if (!content) return;
      content.style.transform = '';
      content.style.opacity = '';
      content.classList.remove('rolling');
      content.style.removeProperty('--roll');
      content.style.removeProperty('--roll-time');
    };
    if (!enabled || !box || !content) {
      reset();
      box?.classList.remove('scrolled');
      return;
    }
    let offset = 0;
    let rolledFor = 0; // the distance the roll animation is set up for (0 = not rolling)
    let pageShownAt = Date.now();
    let fadeTimer: ReturnType<typeof setTimeout> | undefined;

    const place = () => {
      content.style.transform = `translate3d(0, ${-offset}px, 0)`;
      box.classList.toggle('scrolled', offset > 0 || rolledFor > 0); // fade the top edge too
    };
    const stopRoll = () => {
      if (!rolledFor) return;
      rolledFor = 0;
      content.classList.remove('rolling');
    };
    const roll = (max: number) => {
      if (rolledFor && Math.abs(rolledFor - max) < 8) return; // already rolling this distance
      const moving = Math.max(4, max / ROLL_SPEED); // seconds for one way
      content.style.setProperty('--roll', `${-max}px`);
      content.style.setProperty('--roll-time', `${(moving * 2) / (1 - ROLL_HOLD * 2)}s`);
      if (rolledFor) { content.classList.remove('rolling'); void content.offsetHeight; } // restart with the new distance
      rolledFor = max;
      offset = 0;
      content.style.transform = '';
      content.classList.add('rolling');
      box.classList.add('scrolled');
    };
    const moveTo = (y: number) => {
      const rounded = Math.round(y);
      if (rounded === offset && !rolledFor) return;
      stopRoll();
      offset = rounded;
      if (mode !== 'fade') { place(); return; }
      clearTimeout(fadeTimer);
      content.style.opacity = '0';
      fadeTimer = setTimeout(() => { place(); content.style.opacity = '1'; }, FADE_MS);
    };

    const tick = () => {
      const max = Math.max(0, content.scrollHeight - box.clientHeight);
      if (max <= 1) { moveTo(0); return; }
      const target = focus ? (content.querySelector(focus) as HTMLElement | null) : null;
      if (target) {
        // Keep the focused element a quarter of the way down; only move when it would leave
        // the comfortable middle of the view, so it doesn't twitch on every change.
        const top = target.getBoundingClientRect().top - content.getBoundingClientRect().top;
        const want = Math.max(0, Math.min(max, top - box.clientHeight * 0.25));
        const inView = top - offset >= box.clientHeight * 0.1 && top - offset + target.offsetHeight <= box.clientHeight * 0.85;
        if (rolledFor || !inView || offset > max) moveTo(want);
        pageShownAt = Date.now();
        return;
      }
      if (mode === 'roll') { roll(max); return; }
      if (offset > max) moveTo(max);
      if (Date.now() - pageShownAt < PAGE_TIME) return;
      pageShownAt = Date.now();
      moveTo(offset >= max ? 0 : Math.min(max, offset + box.clientHeight - OVERLAP));
    };

    tick();
    const t = setInterval(tick, 500);
    return () => { clearInterval(t); clearTimeout(fadeTimer); reset(); box.classList.remove('scrolled'); };
  }, [enabled, focus, mode]);

  return (
    <div ref={outer} className={`autoscroll${enabled ? ` on ${mode}` : ''}`}>
      <div ref={inner} className="autoscroll-inner">{children}</div>
    </div>
  );
}
