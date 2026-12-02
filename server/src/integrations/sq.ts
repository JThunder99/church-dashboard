import net from 'node:net';
import { config } from '../config.js';
import type { MixerChannel, MixerState } from '../types.js';

/**
 * Allen & Heath SQ-5 / SQ-6 / SQ-7 driver.
 *
 * Uses the SQ MIDI protocol over TCP (port 51325). Parameters are NRPN messages:
 *   - Input N mute:        MSB 0x00, LSB N-1  (value 1 = muted)
 *   - Input N level to LR: MSB 0x40, LSB N-1  (14-bit fader position)
 * A "get" is NRPN select + Data Increment (CC 0x60) with value 0x7F; the console replies
 * with NRPN select + Data Entry MSB (CC 0x06) + Data Entry LSB (CC 0x26).
 *
 * The protocol exposes no channel names or metering, so names come from church.config.json
 * and the dashboard shows fader position instead of signal level.
 */

const SQ_INPUTS = 48;
const MUTE_MSB = 0x00;
const LR_LEVEL_MSB = 0x40;

function getRequest(status: number, msb: number, lsb: number): number[] {
  return [status, 0x63, msb, status, 0x62, lsb, status, 0x60, 0x7f];
}

/** Parses a stream of MIDI CC bytes (with running status) into NRPN values keyed "msb:lsb". */
export function parseNrpn(bytes: Buffer, midiChannel: number): Map<string, number> {
  const out = new Map<string, number>();
  const want = 0xb0 | (midiChannel - 1);
  let status = 0;
  let msb = -1, lsb = -1, vc = 0;
  for (let i = 0; i < bytes.length; ) {
    if (bytes[i] & 0x80) { status = bytes[i++]; continue; }
    if (i + 1 >= bytes.length) break;
    const cc = bytes[i], val = bytes[i + 1];
    i += 2;
    if (status !== want) continue;
    if (cc === 0x63) msb = val;
    else if (cc === 0x62) lsb = val;
    else if (cc === 0x06) vc = val;
    else if (cc === 0x26 && msb >= 0 && lsb >= 0) out.set(`${msb}:${lsb}`, (vc << 7) | val);
  }
  return out;
}

export async function fetchSQ(): Promise<MixerState> {
  const host = config.mixer.host;
  const port = config.mixer.port ?? 51325;
  const midiChannel = config.mixer.midiChannel ?? 1;
  if (!host) return { health: 'offline', model: null, channels: [], error: 'Add the mixer’s IP address in ⚙ Settings' };

  const wanted = config.mixer.channels.filter((c) => c.channel >= 1 && c.channel <= SQ_INPUTS);
  const status = 0xb0 | (midiChannel - 1);

  try {
    const data = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      const sock = net.connect({ host, port });
      sock.setTimeout(2000);
      sock.on('connect', () => {
        const req: number[] = [];
        for (const { channel } of wanted) {
          req.push(...getRequest(status, MUTE_MSB, channel - 1), ...getRequest(status, LR_LEVEL_MSB, channel - 1));
        }
        sock.write(Buffer.from(req));
        setTimeout(() => sock.end(), 500);
      });
      sock.on('data', (d) => chunks.push(d));
      sock.on('timeout', () => { sock.destroy(); reject(new Error(`Timeout talking to SQ at ${host}:${port}`)); });
      sock.on('error', reject);
      sock.on('close', () => resolve(Buffer.concat(chunks)));
    });

    const values = parseNrpn(data, midiChannel);
    if (!values.size) throw new Error(`No reply from SQ at ${host}:${port} (check MIDI channel ${midiChannel})`);

    const channels: MixerChannel[] = wanted.map(({ channel, name }) => ({
      channel,
      name: name || `Ip ${channel}`,
      fader: (values.get(`${LR_LEVEL_MSB}:${channel - 1}`) ?? 0) / 0x3fff,
      muted: values.get(`${MUTE_MSB}:${channel - 1}`) === 1,
      level: null,
    }));
    return { health: 'ok', model: 'Allen & Heath SQ', channels };
  } catch (err) {
    return { health: 'error', model: null, channels: [], error: String(err) };
  }
}
