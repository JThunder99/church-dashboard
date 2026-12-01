import net from 'node:net';
import { config } from '../config.js';
import type { MicState, MicsState } from '../types.js';

/** Queries one Shure ULX-D/QLX-D/Axient receiver over its TCP command-string API (port 2202). */
function queryReceiver(host: string): Promise<MicState[]> {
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
      const chans = new Set([...fields.keys()].map((k) => Number(k.split(':')[0])));
      resolve([...chans].sort().map((c) => {
        const bars = Number(fields.get(`${c}:BATT_BARS`));
        return {
          receiver: host,
          channel: c,
          name: fields.get(`${c}:CHAN_NAME`) || `${host} ch${c}`,
          battery: bars >= 0 && bars <= 5 ? bars : null, // 255 = unknown
          rf: Math.min(5, Math.round(Number(fields.get(`${c}:RX_RF_LVL`) ?? 0) / 20)),
          audio: Math.min(1, Number(fields.get(`${c}:AUDIO_LVL`) ?? 0) / 50),
          muted: fields.get(`${c}:AUDIO_MUTE`) === 'ON',
        };
      }));
    });
  });
}

export async function fetchMics(): Promise<MicsState> {
  if (!config.shure.receivers.length) return { health: 'offline', mics: [], error: 'SHURE_RECEIVERS not set' };
  const results = await Promise.allSettled(config.shure.receivers.map(queryReceiver));
  const mics = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  const failed = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
  const lowBatt = mics.some((m) => m.battery !== null && m.battery <= 1);
  return {
    health: failed.length === results.length ? 'error' : failed.length || lowBatt ? 'warn' : 'ok',
    mics,
    error: failed.length ? failed.map((f) => String(f.reason)).join('; ') : undefined,
  };
}
