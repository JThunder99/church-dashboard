import net from 'node:net';
import { EventEmitter } from 'node:events';
import { config } from '../config.js';
import type { MixerChannel, MixerState } from '../types.js';
import type { ChurchConfig } from '../configSchema.js';

/**
 * Allen & Heath SQ-5 / SQ-6 / SQ-7 driver.
 *
 * Uses the SQ MIDI protocol over TCP (port 51325). Parameters are NRPN messages:
 *   - Mutes (value 1 = muted), MSB 0x00:
 *       Input N 0x00 + N-1 · Group N 0x30 + N-1 · Main LR 0x44 · Aux N 0x45 + N-1
 *   - Input N level to LR: MSB 0x40, LSB N-1 (14-bit fader position)
 * A "get" is NRPN select + Data Increment (CC 0x60) with value 0x7F; the console replies
 * with NRPN select + Data Entry MSB (CC 0x06) + Data Entry LSB (CC 0x26). The console also
 * sends these messages by itself when something changes on the surface, and a recalled scene
 * as Bank Select + Program Change.
 *
 * One connection stays open: changes from the console arrive immediately, and everything is
 * re-read every 2 seconds in case a message was missed. The protocol exposes no channel names
 * or metering, so names come from church.config.json and the dashboard shows fader position.
 */

const SQ_INPUTS = 48;
const MUTE_MSB = 0x00;
const LR_LEVEL_MSB = 0x40;
const LR_MUTE_LSB = 0x44;
const GROUP_MUTE_LSB = 0x30; // Group 1..12
const AUX_MUTE_LSB = 0x45; // Aux 1..12
const BUSES = 12;
const DCA_MUTE_MSB = 0x02; // DCA 1..8: LSB 0x00..0x07
const MUTE_GROUP_MSB = 0x04; // Mute group 1..8: LSB 0x00..0x07
const MASTER_MSB = 0x4f; // Output levels: LR 0x00, Aux N 0x00 + N, DCA N 0x1F + N
const DCA_LEVEL_LSB = 0x20;

/** Input N's send level into Aux A: parameter 0x4044 + (N-1)*12 + (A-1), split into 7-bit MSB/LSB. */
export function auxSendParam(input: number, aux: number): [number, number] {
  const n = 0x40 * 128 + 0x44 + (input - 1) * 12 + (aux - 1);
  return [n >> 7, n & 0x7f];
}

/** dB ↔ 14-bit value points from the SQ MIDI Protocol's reference tables (VC/VF). */
const LINEAR_TAPER: [number, number][] = [
  [-89, 0x2416], [-85, 0x2771], [-80, 0x2c42], [-75, 0x3114], [-70, 0x3565], [-65, 0x3a37], [-60, 0x3f09],
  [-55, 0x435a], [-50, 0x482c], [-45, 0x4c7d], [-40, 0x514f], [-38, 0x533c], [-36, 0x552a], [-35, 0x5621],
  [-34, 0x5717], [-33, 0x580e], [-32, 0x5905], [-31, 0x597c], [-30, 0x5a72], [-29, 0x5b69], [-28, 0x5c60],
  [-27, 0x5d56], [-26, 0x5e4d], [-25, 0x5f44], [-24, 0x603b], [-23, 0x6131], [-22, 0x6228], [-21, 0x631f],
  [-20, 0x6416], [-19, 0x650c], [-18, 0x6603], [-17, 0x667a], [-16, 0x6771], [-15, 0x6867], [-14, 0x695e],
  [-13, 0x6a55], [-12, 0x6b4b], [-11, 0x6c42], [-10, 0x6d39], [-9, 0x6e2f], [-8, 0x6f26], [-7, 0x701d],
  [-6, 0x7114], [-5, 0x720a], [-4, 0x7301], [-3, 0x7378], [-2, 0x746f], [-1, 0x7565], [0, 0x765c],
  [1, 0x7753], [2, 0x7849], [3, 0x7940], [4, 0x7a37], [5, 0x7b2e], [6, 0x7c24], [7, 0x7d1b], [8, 0x7e12],
  [9, 0x7f08], [10, 0x7f7f],
];
const AUDIO_TAPER: [number, number][] = [
  [-89, 0x0140], [-85, 0x0200], [-80, 0x0240], [-75, 0x0340], [-70, 0x0400], [-65, 0x0500], [-60, 0x0600],
  [-55, 0x0700], [-50, 0x0800], [-45, 0x0c00], [-40, 0x0f40], [-38, 0x1240], [-36, 0x1540], [-35, 0x1700],
  [-34, 0x1900], [-33, 0x1a40], [-32, 0x1c00], [-31, 0x1d40], [-30, 0x1f00], [-29, 0x2040], [-28, 0x2200],
  [-27, 0x2340], [-26, 0x2500], [-25, 0x2640], [-24, 0x2840], [-23, 0x2a00], [-22, 0x2b40], [-21, 0x2d00],
  [-20, 0x2e40], [-19, 0x3000], [-18, 0x3140], [-17, 0x3300], [-16, 0x3440], [-15, 0x3600], [-14, 0x3800],
  [-13, 0x3940], [-12, 0x3b00], [-11, 0x3c40], [-10, 0x3e00], [-9, 0x4140], [-8, 0x4440], [-7, 0x4800],
  [-6, 0x4b40], [-5, 0x4e40], [-4, 0x5240], [-3, 0x5640], [-2, 0x5a00], [-1, 0x5e00], [0, 0x6200],
  [1, 0x6540], [2, 0x6900], [3, 0x6c40], [4, 0x7000], [5, 0x7340], [6, 0x7540], [7, 0x7800], [8, 0x7a40],
  [9, 0x7d00], [10, 0x7f40],
];

/**
 * Converts the 14-bit (VC<<7 | VF) value the SQ sends into dB, interpolating its reference
 * table; values below the -89 dB point are -Infinity (fader down).
 */
/** The tables above are written as the PDF prints them (VC then VF bytes); values are VC*128 + VF. */
const toValue = (t: [number, number][]): [number, number][] => t.map(([db, h]) => [db, (h >> 8) * 128 + (h & 0xff)]);
const LINEAR = toValue(LINEAR_TAPER);
const AUDIO = toValue(AUDIO_TAPER);

export function sqDb(value: number, law: 'linear' | 'audio' = 'linear'): number {
  const t = law === 'audio' ? AUDIO : LINEAR;
  if (value < t[0][1]) return -Infinity;
  for (let i = 1; i < t.length; i++) {
    const [d1, v1] = t[i];
    if (value <= v1) {
      const [d0, v0] = t[i - 1];
      return d0 + ((value - v0) / (v1 - v0)) * (d1 - d0);
    }
  }
  return 10;
}

const key = (msb: number, lsb: number) => `${msb}:${lsb}`;

function getRequest(status: number, msb: number, lsb: number): number[] {
  return [status, 0x63, msb, status, 0x62, lsb, status, 0x60, 0x7f];
}

/**
 * Reads a MIDI byte stream (running status, split across reads) and reports NRPN values and
 * program changes on one MIDI channel.
 */
export class NrpnParser {
  private status = 0;
  private pending: number[] = [];
  private msb = -1;
  private lsb = -1;
  private vc = 0;
  private bank = 0;

  constructor(
    private midiChannel: number,
    private onValue: (key: string, value: number) => void,
    private onProgram: (bank: number, program: number) => void = () => {},
  ) {}

  feed(bytes: Uint8Array) {
    const cc = 0xb0 | (this.midiChannel - 1);
    const pc = 0xc0 | (this.midiChannel - 1);
    for (const b of bytes) {
      if (b & 0x80) {
        if (b >= 0xf8) continue; // real-time bytes don't affect running status
        this.status = b;
        this.pending = [];
        continue;
      }
      this.pending.push(b);
      if (this.status === pc && this.pending.length === 1) {
        this.onProgram(this.bank, b);
        this.pending = [];
      } else if (this.pending.length === 2) {
        const [n, v] = this.pending;
        this.pending = [];
        if (this.status !== cc) continue;
        if (n === 0x63) this.msb = v;
        else if (n === 0x62) this.lsb = v;
        else if (n === 0x06) this.vc = v;
        else if (n === 0x26 && this.msb >= 0 && this.lsb >= 0) this.onValue(key(this.msb, this.lsb), (this.vc << 7) | v);
        else if (n === 0x00) this.bank = v;
      } else if ((this.status & 0xf0) === 0xc0 || (this.status & 0xf0) === 0xd0) {
        this.pending = []; // other channels' one-byte messages
      }
    }
  }
}

/** Parses a whole buffer into NRPN values keyed "msb:lsb". */
export function parseNrpn(bytes: Buffer, midiChannel: number): Map<string, number> {
  const out = new Map<string, number>();
  new NrpnParser(midiChannel, (k, v) => out.set(k, v)).feed(bytes);
  return out;
}

/** The open connection to one console. */
class SqLink extends EventEmitter {
  values = new Map<string, number>();
  scene: number | null = null;
  lastReply = 0;
  error = '';
  private sock: net.Socket | null = null;
  private poll?: ReturnType<typeof setInterval>;
  private retry?: ReturnType<typeof setTimeout>;
  private backoff = 2000;
  private closed = false;
  private parser: NrpnParser;

  constructor(readonly host: string, readonly port: number, readonly midiChannel: number,
    private wanted: () => { channels: number[]; auxes: number[] }) {
    super();
    this.parser = new NrpnParser(midiChannel, (k, v) => {
      this.lastReply = Date.now();
      if (this.values.get(k) !== v) { this.values.set(k, v); this.emit('change'); }
    }, (bank, program) => {
      this.lastReply = Date.now();
      const scene = bank * 128 + program + 1;
      if (scene !== this.scene) { this.scene = scene; this.emit('change'); }
    });
    this.connect();
  }

  private connect() {
    if (this.closed) return;
    const sock = net.connect({ host: this.host, port: this.port });
    this.sock = sock;
    sock.setNoDelay(true);
    sock.setKeepAlive(true, 5000);
    sock.on('connect', () => {
      this.backoff = 2000;
      this.error = '';
      this.requestAll();
      this.poll = setInterval(() => this.requestAll(), 2000);
    });
    sock.on('data', (d) => this.parser.feed(d));
    sock.on('error', (err: NodeJS.ErrnoException) => {
      this.error = err.code === 'ECONNREFUSED'
        ? `The SQ at ${this.host}:${this.port} refused the connection`
        : err.code === 'EHOSTUNREACH' || err.code === 'ETIMEDOUT'
          ? `Can't reach the SQ at ${this.host}. Check its IP address in ⚙ Settings`
          : err.code === 'ECONNRESET' || err.code === 'EPIPE'
            // The SQ takes one MIDI network connection at a time and drops any other.
            ? `The SQ at ${this.host} dropped the connection. It allows one network MIDI connection at a time: `
              + 'is another Church Dashboard server (or A&H MIDI Control) connected to it? Retrying…'
            : `SQ: ${err.message}`;
    });
    sock.on('close', () => {
      clearInterval(this.poll);
      if (this.closed) return;
      this.retry = setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 10_000);
    });
  }

  private polls = 0;

  /**
   * Asks the console for every value the dashboard shows. Monitor-mix sends (many values) are
   * re-read every third time; the console also reports their changes as they happen.
   */
  private requestAll() {
    const status = 0xb0 | (this.midiChannel - 1);
    const get = (msb: number, lsb: number) => req.push(...getRequest(status, msb, lsb));
    const req: number[] = [];
    const { channels, auxes } = this.wanted();
    for (const ch of channels) { get(MUTE_MSB, ch - 1); get(LR_LEVEL_MSB, ch - 1); }
    get(MUTE_MSB, LR_MUTE_LSB);
    for (let i = 0; i < BUSES; i++) { get(MUTE_MSB, AUX_MUTE_LSB + i); get(MUTE_MSB, GROUP_MUTE_LSB + i); }
    for (let i = 0; i < 8; i++) { get(DCA_MUTE_MSB, i); get(MASTER_MSB, DCA_LEVEL_LSB + i); get(MUTE_GROUP_MSB, i); }
    for (const a of auxes) get(MASTER_MSB, a);
    if (this.polls++ % 3 === 0) {
      for (const a of auxes) for (const ch of channels) get(...auxSendParam(ch, a));
    }
    this.sock?.write(Buffer.from(req));
  }

  close() {
    this.closed = true;
    clearInterval(this.poll);
    clearTimeout(this.retry);
    this.sock?.destroy();
  }
}

let link: SqLink | null = null;
const changeListeners = new Set<() => void>();

/** Called whenever the console reports a change (for pushing it to screens right away). */
export function onSqChange(cb: () => void) {
  changeListeners.add(cb);
}

function currentLink(): SqLink | null {
  const host = config.mixer.host;
  if (config.mixer.type !== 'sq' || !host) { link?.close(); link = null; return null; }
  const port = config.mixer.port ?? 51325;
  const midiChannel = config.mixer.midiChannel ?? 1;
  if (!link || link.host !== host || link.port !== port || link.midiChannel !== midiChannel) {
    link?.close();
    link = new SqLink(host, port, midiChannel, () => ({
      channels: config.mixer.channels.map((c) => c.channel).filter((c) => c >= 1 && c <= SQ_INPUTS),
      auxes: config.mixer.auxes.map((a) => a.number),
    }));
    link.on('change', () => { for (const cb of changeListeners) cb(); });
  }
  return link;
}

/** Builds the dashboard's view from what the console has reported. */
export function sqState(
  values: Map<string, number>,
  mixer: Pick<ChurchConfig['mixer'], 'channels' | 'faderLaw' | 'dcas' | 'auxes' | 'muteGroups'>,
  scene: number | null,
): Omit<MixerState, 'health'> {
  const on = (msb: number, lsb: number) => values.get(key(msb, lsb)) === 1;
  const muted = (lsb: number) => on(MUTE_MSB, lsb);
  const known = (lsb: number) => values.has(key(MUTE_MSB, lsb));
  const level = (msb: number, lsb: number) => {
    const v = values.get(key(msb, lsb));
    const db = v === undefined ? null : sqDb(v, mixer.faderLaw);
    // JSON has no -Infinity: a fader all the way down is sent as -999 dB (shown as −∞).
    return { fader: (v ?? 0) / 0x3fff, db: db === -Infinity ? -999 : db };
  };
  const channels = mixer.channels.filter((c) => c.channel >= 1 && c.channel <= SQ_INPUTS);
  const chName = (c: { channel: number; name: string }) => c.name || `Ip ${c.channel}`;

  const outputs: { name: string; muted: boolean }[] = [];
  const auxName = (n: number) => mixer.auxes.find((a) => a.number === n)?.name || `Aux ${n}`;
  for (let i = 0; i < BUSES; i++) {
    if (known(AUX_MUTE_LSB + i)) outputs.push({ name: auxName(i + 1), muted: muted(AUX_MUTE_LSB + i) });
  }
  for (let i = 0; i < BUSES; i++) {
    if (known(GROUP_MUTE_LSB + i)) outputs.push({ name: `Group ${i + 1}`, muted: muted(GROUP_MUTE_LSB + i) });
  }
  const dcaName = (n: number) => mixer.dcas.find((d) => d.number === n)?.name;
  const mgName = (n: number) => mixer.muteGroups.find((g) => g.number === n)?.name;

  return {
    model: 'Allen & Heath SQ',
    channels: channels.map((c): MixerChannel => {
      const l = level(LR_LEVEL_MSB, c.channel - 1);
      return { channel: c.channel, name: chName(c), fader: l.fader, db: l.db, muted: muted(c.channel - 1), level: null };
    }),
    mainMuted: muted(LR_MUTE_LSB),
    outputs,
    scene,
    dcas: mixer.dcas.map((d) => ({
      number: d.number,
      name: d.name || `DCA ${d.number}`,
      ...level(MASTER_MSB, DCA_LEVEL_LSB + d.number - 1),
      muted: on(DCA_MUTE_MSB, d.number - 1),
    })),
    mutedDcas: Array.from({ length: 8 }, (_, i) => i + 1)
      .filter((n) => on(DCA_MUTE_MSB, n - 1))
      .map((n) => (dcaName(n) ? `DCA ${n} ${dcaName(n)}` : `DCA ${n}`)),
    activeMuteGroups: Array.from({ length: 8 }, (_, i) => i + 1)
      .filter((n) => on(MUTE_GROUP_MSB, n - 1))
      .map((n) => (mgName(n) ? `Mute group ${n} ${mgName(n)}` : `Mute group ${n}`)),
    mixes: mixer.auxes.map((a) => ({
      number: a.number,
      name: a.name || `Aux ${a.number}`,
      master: { number: a.number, name: a.name || `Aux ${a.number}`, ...level(MASTER_MSB, a.number), muted: muted(AUX_MUTE_LSB + a.number - 1) },
      sends: channels.map((c) => ({ number: c.channel, name: chName(c), ...level(...auxSendParam(c.channel, a.number)), muted: muted(c.channel - 1) })),
    })),
  };
}

/**
 * Opens, keeps or closes the SQ connection to match Settings. Closing matters: the SQ allows one
 * network MIDI connection, so a server that's no longer using the SQ must let go of it right away.
 */
export function syncSqConnection() {
  currentLink();
}

export async function fetchSQ(): Promise<MixerState> {
  syncSqConnection();
  if (!config.mixer.host) return { health: 'offline', model: null, channels: [], error: 'Add the mixer’s IP address in ⚙ Settings' };
  const l = currentLink()!;
  // Just connected: give the console a moment to answer before reporting.
  if (!l.lastReply) await new Promise((r) => setTimeout(r, 600));
  const fresh = Date.now() - l.lastReply < 6000;
  if (!fresh) {
    return {
      health: 'error',
      model: null,
      channels: [],
      error: l.error || `No reply from the SQ at ${l.host}:${l.port}. Check the IP address and MIDI channel ${l.midiChannel}`,
    };
  }
  return { health: 'ok', ...sqState(l.values, config.mixer, l.scene) };
}
