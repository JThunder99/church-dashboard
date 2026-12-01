import dgram from 'node:dgram';
import { config } from '../config.js';
import type { MixerChannel, MixerState } from '../types.js';
import { decode, encode } from './osc.js';

const CHANNELS = 16;

/** Queries a Behringer X32 / Midas M32 over OSC (UDP 10023) for names, faders and mutes. */
export async function fetchMixer(): Promise<MixerState> {
  const { host, port } = config.mixer;
  if (!host) return { health: 'offline', model: null, channels: [], error: 'MIXER_HOST not set' };

  const sock = dgram.createSocket('udp4');
  const replies = new Map<string, (number | string)[]>();
  sock.on('message', (msg) => {
    try { const m = decode(msg); replies.set(m.address, m.args); } catch { /* ignore malformed */ }
  });

  const send = (addr: string) => new Promise<void>((ok) => sock.send(encode(addr), port, host, () => ok()));
  try {
    await new Promise<void>((ok) => sock.bind(0, ok));
    await send('/info');
    for (let ch = 1; ch <= CHANNELS; ch++) {
      const n = String(ch).padStart(2, '0');
      await send(`/ch/${n}/config/name`);
      await send(`/ch/${n}/mix/fader`);
      await send(`/ch/${n}/mix/on`);
    }
    await new Promise((r) => setTimeout(r, 500));
    if (!replies.size) throw new Error(`No reply from mixer at ${host}:${port}`);

    const channels: MixerChannel[] = [];
    for (let ch = 1; ch <= CHANNELS; ch++) {
      const n = String(ch).padStart(2, '0');
      channels.push({
        channel: ch,
        name: String(replies.get(`/ch/${n}/config/name`)?.[0] || `Ch ${ch}`),
        fader: Number(replies.get(`/ch/${n}/mix/fader`)?.[0] ?? 0),
        muted: replies.get(`/ch/${n}/mix/on`)?.[0] === 0,
        level: 0, // live metering needs a /meters subscription — future work
      });
    }
    const info = replies.get('/info');
    return { health: 'ok', model: info ? String(info[2]) : null, channels };
  } catch (err) {
    return { health: 'error', model: null, channels: [], error: String(err) };
  } finally {
    sock.close();
  }
}
