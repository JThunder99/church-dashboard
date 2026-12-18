import { useEffect, useRef, type ReactNode } from 'react';

const PAGE_TIME = 10_000; // ms each page stays still
const OVERLAP = 48; // px of the previous page kept in view after a page turn

/**
 * On a TV nobody can scroll: when the content is taller than the space, it shows one page at a
 * time and glides to the next every 10 seconds, back to the top after the last. The glide is a
 * GPU transform with easing, so it stays smooth on a TV. With `focus` (a CSS selector) and a
 * matching element, it keeps that element in view instead (e.g. the live service item or slide).
 */
export function AutoScroll({ enabled, focus, children }: { enabled: boolean; focus?: string; children: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = outer.current;
    const content = inner.current;
    if (!enabled || !box || !content) {
      if (content) content.style.transform = '';
      box?.classList.remove('scrolled');
      return;
    }
    let offset = 0;
    let pageShownAt = Date.now();

    const moveTo = (y: number) => {
      const rounded = Math.round(y);
      if (rounded === offset) return;
      offset = rounded;
      content.style.transform = `translate3d(0, ${-offset}px, 0)`;
      box.classList.toggle('scrolled', offset > 0); // fade the top edge too while scrolled down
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
        if (!inView || offset > max) moveTo(want);
        pageShownAt = Date.now();
        return;
      }
      if (offset > max) moveTo(max);
      if (Date.now() - pageShownAt < PAGE_TIME) return;
      pageShownAt = Date.now();
      moveTo(offset >= max ? 0 : Math.min(max, offset + box.clientHeight - OVERLAP));
    };

    tick();
    const t = setInterval(tick, 500);
    return () => clearInterval(t);
  }, [enabled, focus]);

  return (
    <div ref={outer} className={`autoscroll${enabled ? ' on' : ''}`}>
      <div ref={inner} className="autoscroll-inner">{children}</div>
    </div>
  );
}
