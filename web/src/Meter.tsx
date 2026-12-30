/**
 * A level bar. The colours are painted once across the whole track and a cover slides back to
 * uncover them, so a changing level only moves a layer: the browser never redraws the card.
 * `fader` is a position, not a loudness, so it's one calm colour; `level` runs green to red.
 */
export function Meter({ value, kind = 'level' }: { value: number; kind?: 'level' | 'fader' }) {
  const v = Math.min(1, Math.max(0, value || 0));
  return <div className={`meter ${kind}`}><div style={{ transform: `scaleX(${(1 - v).toFixed(3)})` }} /></div>;
}
