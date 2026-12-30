import { memo, useEffect, useRef, useState } from 'react';
import type { MediaPlayback, ProPresenterState, ProSlide } from '../../server/src/types';
import { AutoScroll, type PageChange } from './AutoScroll';
import { BoltIcon, ImageIcon, LoopIcon, PauseIcon, PlayIcon } from './Icons';

/** Smaller picture for the slide grid (server thumbnails only; sample data uses data: URLs). */
const small = (url: string) => (url.startsWith('/api/') ? `${url}${url.includes('?') ? '&' : '?'}size=small` : url);

/** 83 -> "1:23", 3723 -> "1:02:03". */
export function clock(total: number) {
  const s = Math.max(0, Math.floor(total));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Re-renders every `ms` while `active`. */
function useTick(active: boolean, ms = 250) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [active, ms]);
}

const LAYER_NAME: Record<MediaPlayback['layer'], string> = {
  presentation: 'Video',
  announcement: 'Announcement',
  audio: 'Audio',
};

/** One media item with a live countdown to its end. */
function Media({ m, sampledAt }: { m: MediaPlayback; sampledAt: number }) {
  useTick(m.playing);
  const since = m.playing ? (Date.now() - sampledAt) / 1000 : 0;
  const elapsed = m.elapsed === null ? null : Math.min(m.elapsed + since, m.length ?? Infinity);
  const remaining = m.length !== null && elapsed !== null ? Math.max(0, m.length - elapsed) : null;
  // No running time: a still image (or ProPresenter didn't say), not something to count down.
  const still = m.length === null && !m.audioOnly && /\.(png|jpe?g|gif|heic|tiff?|bmp|webp|psd)$/i.test(m.name);
  // A looping video's end isn't the end, so it doesn't get the red last-10-seconds warning.
  const ending = m.playing && !m.loops && remaining !== null && remaining <= 10;
  return (
    <div className={`media ${still ? 'still' : m.playing ? 'playing' : 'paused'} ${ending ? 'ending' : ''} ${m.loops ? 'looping' : ''}`}>
      {m.thumb && <img className="media-thumb" src={m.thumb} alt="" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
      <div className="media-info">
        <span className="media-layer">
          {still ? <ImageIcon /> : m.playing ? <PlayIcon /> : <PauseIcon />} {still ? 'Image' : m.audioOnly && m.layer !== 'audio' ? 'Audio' : LAYER_NAME[m.layer]}
          {m.loops && <span className="loop-tag" title="Restarts from the beginning when it ends"><LoopIcon /> Loop</span>}
        </span>
        <strong className="media-name" title={m.name}>{m.name}</strong>
        {elapsed !== null && m.length !== null && (
          <span className="media-sub">{clock(elapsed)} / {clock(m.length)}</span>
        )}
      </div>
      {remaining !== null && (
        <div className="media-countdown" title="Time left">
          <span>−{clock(remaining)}</span>
          <small>{!m.playing ? 'paused' : m.loops ? 'until restart' : 'left'}</small>
        </div>
      )}
      {m.length !== null && elapsed !== null && (
        <div className="media-progress"><div style={{ transform: `scaleX(${Math.min(1, elapsed / m.length).toFixed(4)})` }} /></div>
      )}
    </div>
  );
}

/**
 * A slide picture that never waits: the small picture (already loaded for the slide grid) shows
 * at once, and the sharp one fades in over it as soon as it has loaded.
 */
function SlideImage({ slide, number, text, className }: { slide?: ProSlide; number?: number; text: string | null; className: string }) {
  // Which pictures have loaded / failed, by address. (A yes/no reset on every slide change could
  // miss a picture that loads instantly from memory, leaving the small one showing.)
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const thumb = slide?.thumb ?? null;
  const failed = !!thumb && failedSrc === thumb;
  const sharp = !!thumb && loaded === thumb;
  return (
    <figure className={className}>
      {/* The label goes below the picture (figcaption), never over it: lower thirds stay visible. */}
      <div className="pp-pic">
        {thumb && !failed ? (
          <>
            {thumb.startsWith('/api/') && <img className="quick" src={small(thumb)} alt="" />}
            <img key={thumb} className={`sharp${sharp ? ' loaded' : ''}`} src={thumb} alt={text ?? ''}
              ref={(img) => { if (img?.complete && img.naturalWidth > 0 && loaded !== thumb) setLoaded(thumb); }}
              onLoad={() => setLoaded(thumb)} onError={() => setFailedSrc(thumb)} />
          </>
        ) : <div className="slide-text">{text || '—'}</div>}
      </div>
      {slide && (
        <figcaption style={{ borderColor: slide.color ?? undefined }}>
          {/* Same as the slide grid: number, then label or group */}
          {number ? <b className="slide-num">{number}</b> : null}<span className="pp-cap">{slide.label || slide.group}</span>
        </figcaption>
      )}
    </figure>
  );
}

function MediaImage({ m }: { m: MediaPlayback }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [m.thumb]);
  return (
    <figure className="pp-slide current">
      <div className="pp-pic">
        {m.thumb && !failed
          ? <img src={m.thumb} alt={m.name} onError={() => setFailed(true)} />
          : <div className="slide-text">{m.name}</div>}
      </div>
      <figcaption>{m.playing ? <PlayIcon /> : <PauseIcon />}<span className="pp-cap">{m.name}</span></figcaption>
    </figure>
  );
}

const SHOW_SLIDES = 'dashboard-show-slides';

/**
 * Every slide of the presentation. Redrawn only when the slides or the live slide change, not on
 * every timer tick.
 */
const SlideGrid = memo(function SlideGrid({ slides, idx, tv }: { slides: ProSlide[]; idx: number | null; tv: boolean }) {
  return (
    <ol className="slide-grid">
      {slides.map((s, i) => (
        <li key={i} className={i === idx ? 'live' : i === (idx ?? -2) + 1 ? 'upcoming' : ''}>
          {s.thumb ? <img src={small(s.thumb)} alt="" loading={tv ? undefined : 'lazy'} /> : <div className="slide-text small">{s.text || '—'}</div>}
          <span className="slide-tag" style={{ background: s.color ?? undefined }}>{i + 1}{s.label || s.group ? ` ${s.label || s.group}` : ''}</span>
        </li>
      ))}
    </ol>
  );
}, (a, b) => a.idx === b.idx && a.tv === b.tv && a.slides.length === b.slides.length
  && a.slides.every((s, i) => s.thumb === b.slides[i].thumb && s.label === b.slides[i].label && s.color === b.slides[i].color && s.text === b.slides[i].text));

export const ProPresenterCard = memo(function ProPresenterCard({ pp, tv = false, pageChange = 'roll' }: {
  pp: ProPresenterState; tv?: boolean; pageChange?: PageChange;
}) {
  // When this update arrived, so playing media can count down smoothly between updates.
  const sampledAt = useRef(Date.now());
  const last = useRef(pp);
  if (last.current !== pp) { last.current = pp; sampledAt.current = Date.now(); }

  const [showSlides, setShowSlides] = useState(() => {
    try { return localStorage.getItem(SHOW_SLIDES) !== '0'; } catch { return true; }
  });
  const toggleSlides = () => setShowSlides((v) => {
    try { localStorage.setItem(SHOW_SLIDES, v ? '0' : '1'); } catch { /* ignore */ }
    return !v;
  });

  const slides = pp.slides ?? [];
  const idx = pp.slideIndex;
  const current = idx !== null ? slides[idx] : undefined;
  const next = idx !== null ? slides[idx + 1] : undefined;
  const media = pp.media ?? [];
  // A video played from the media bin (no slide presentation): show it as the live picture.
  const liveVideo = media.find((m) => m.layer === 'presentation' && !m.audioOnly);
  // Load the next slide's sharp picture ahead, so it's ready when the slide changes.
  useEffect(() => {
    if (next?.thumb) new Image().src = next.thumb;
  }, [next?.thumb]);
  // ProPresenter reports 00:00:00 when no video is playing: only show a running countdown.
  const showCountdown = !!pp.videoCountdown && /[1-9]/.test(pp.videoCountdown)
    && !media.some((m) => m.playing && m.length !== null);

  const grid = <SlideGrid slides={slides} idx={idx} tv={tv} />;

  return (
    <>
      <div className="pp-head">
      <h3 className="pp-title">{pp.presentation ?? 'No active presentation'}</h3>
      <p className="pp-meta">
        {[pp.presentation && pp.arrangement && pp.arrangement !== 'Master' ? pp.arrangement : null,
          idx !== null && pp.slideCount ? `Slide ${idx + 1} of ${pp.slideCount}` : null].filter(Boolean).map((t) => <span key={t}>{t}</span>)}
        {pp.health === 'ok' && (
          <span className="pp-feed" title={pp.streaming ? 'ProPresenter sends changes the moment they happen' : 'ProPresenter is checked every second'}>
            {pp.streaming ? <><BoltIcon /> Instant updates</> : 'Updates every second'}
          </span>
        )}
      </p>
      </div>

      <div className="pp-now">
        {!current && liveVideo
          ? <MediaImage m={liveVideo} />
          : <SlideImage className="pp-slide current" slide={current} number={idx !== null ? idx + 1 : undefined} text={pp.currentText} />}
        <div className="pp-next-wrap">
          <span className="pp-label">Next</span>
          <SlideImage className="pp-slide next" slide={next} number={idx !== null && next ? idx + 2 : undefined} text={pp.nextText} />
        </div>
      </div>

      {media.map((m) => <Media key={`${m.layer}-${m.name}`} m={m} sampledAt={sampledAt.current} />)}
      {showCountdown && (
        <div className="media playing">
          <div className="media-info"><span className="media-layer">Video countdown</span></div>
          <div className="media-countdown"><span>{pp.videoCountdown}</span></div>
        </div>
      )}

      {pp.timers.length > 0 && (
        <ul className="pp-timers">
          {pp.timers.map((t) => <li key={t.name}><span>{t.name}</span><strong>{t.time}</strong></li>)}
        </ul>
      )}

      {/* On a TV the slide grid fills the rest of the card and keeps the live slide in view. */}
      {slides.length > 0 && tv && (
        <div className="pp-slides tv-grid">
          <AutoScroll enabled focus=".slide-grid li.live" mode={pageChange}>{grid}</AutoScroll>
        </div>
      )}
      {slides.length > 0 && !tv && (
        <div className="pp-slides">
          <button className="link" onClick={toggleSlides}>{showSlides ? 'Hide' : 'Show'} all slides ({slides.length})</button>
          {showSlides && grid}
        </div>
      )}
    </>
  );
});
