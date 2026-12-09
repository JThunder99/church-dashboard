import { config } from '../config.js';
import type { MixerState } from '../types.js';
import { fetchSQ, onSqChange } from './sq.js';

/** Called when the mixer reports a change by itself (SQ only), so screens update right away. */
export const onMixerChange = onSqChange;
import { fetchX32 } from './x32.js';

/** Picks the mixer driver from church.config.json (mixer.type). */
export async function fetchMixer(): Promise<MixerState> {
  switch (config.mixer.type) {
    case 'sq': return fetchSQ();
    case 'x32': return fetchX32();
    default: return { health: 'offline', model: null, channels: [], error: 'Choose your mixer in ⚙ Settings' };
  }
}
