import net from 'node:net';
import { config } from '../config.js';
import type { MicState, MicsState } from '../types.js';

type Reading = { name?: string; battery: number | null; rf: number; audio: number; muted: boolean };

/** Queries one Shure ULX-D/QLX-D/Axient receiver over its TCP command-string API (port 2202). */
function queryReceiver(host: string): Promise<Map<number, Reading>> {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host, port: 2202 });
    const fields = new Map<string, string>();
    let buf = '';
    sock.setTimeout(2000);
    sock.on('connect', () => {
      sock.write('< GET 0 CHAN_NAME >< GET 0 BATT_BARS >< GET 0 RX_RF_LVL >< GET 0 AUDIO_LVL >< GET 0 AUDIO_MUTE >');
      setTimeout(() => sock.end(), 600);
    });
    sock.on('data', (d) => {
      buf += d.toString();
      for (const m of buf.matchAll(/< REP (\d+) (\w+) \{?([^}>]*?)\}? >/g)) fields.set(`${m[1]}:${m[2]}`, m[3].trim());
    });
    sock.on('timeout', () => { sock.destroy(); reject(new Error(`Timeout talking to ${host}`)); });
    sock.on('error', reject);
    sock.on('close', () => {
      const out = new Map<number, Reading>();
      for (const c of new Set([...fields.keys()].map((k) => Number(k.split(':')[0])))) {
        const bars = Number(fields.get(`${c}:BATT_BARS`));
        out.set(c, {
          name: fields.get(`${c}:CHAN_NAME`),
          battery: bars >= 0 && bars <= 5 ? bars : null, // 255 = unknown
          rf: Math.min(5, Math.round(Number(fields.get(`${c}:RX_RF_LVL`) ?? 0) / 20)),
          audio: Math.min(1, Number(fields.get(`${c}:AUDIO_LVL`) ?? 0) / 50),
          muted: fields.get(`${c}:AUDIO_MUTE`) === 'ON',
        });
      }
      resolve(out);
    });
  });
}

/** Builds the mic list from church.config.json. Only mics with a `receiver` are polled. */
export async function fetchMics(): Promise<MicsState> {
  if (!config.mics.length) return { health: 'offline', mics: [], error: 'Add your wireless mics in ⚙ Settings' };

  const hosts = [...new Set(config.mics.map((m) => m.receiver).filter((h): h is string => !!h))];
  const settled = await Promise.allSettled(hosts.map(queryReceiver));
  const byHost = new Map(hosts.map((h, i) => [h, settled[i]]));
  const errors = settled.flatMap((r) => (r.status === 'rejected' ? [String(r.reason)] : []));

  const mics: MicState[] = config.mics.map((m) => {
    const blank = { name: m.name, receiver: m.receiver ?? null, channel: m.channel ?? null, battery: null, rf: null, audio: null, muted: null };
    if (!m.receiver) return { ...blank, monitored: false };
    const res = byHost.get(m.receiver);
    const r = res?.status === 'fulfilled' ? res.value.get(m.channel ?? 1) : undefined;
    return r ? { ...blank, monitored: true, battery: r.battery, rf: r.rf, audio: r.audio, muted: r.muted } : { ...blank, monitored: true };
  });

  const lowBatt = mics.some((m) => m.battery !== null && m.battery <= 1);
  return {
    health: hosts.length === 0 ? 'ok' : errors.length === hosts.length ? 'error' : errors.length || lowBatt ? 'warn' : 'ok',
    mics,
    error: errors.length ? errors.join('; ') : undefined,
  };
}
