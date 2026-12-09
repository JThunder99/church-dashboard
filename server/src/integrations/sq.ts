import net from 'node:net';
import { EventEmitter } from 'node:events';
import { config } from '../config.js';
import type { MixerChannel, MixerState } from '../types.js';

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

  constructor(readonly host: string, readonly port: number, readonly midiChannel: number, private wanted: () => number[]) {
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
          : `SQ: ${err.message}`;
    });
    sock.on('close', () => {
      clearInterval(this.poll);
      if (this.closed) return;
      this.retry = setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 10_000);
    });
  }

  /** Asks the console for every value the dashboard shows. */
  private requestAll() {
    const status = 0xb0 | (this.midiChannel - 1);
    const req: number[] = [];
    for (const ch of this.wanted()) req.push(...getRequest(status, MUTE_MSB, ch - 1), ...getRequest(status, LR_LEVEL_MSB, ch - 1));
    req.push(...getRequest(status, MUTE_MSB, LR_MUTE_LSB));
    for (let i = 0; i < BUSES; i++) req.push(...getRequest(status, MUTE_MSB, AUX_MUTE_LSB + i), ...getRequest(status, MUTE_MSB, GROUP_MUTE_LSB + i));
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
    link = new SqLink(host, port, midiChannel, () =>
      config.mixer.channels.map((c) => c.channel).filter((c) => c >= 1 && c <= SQ_INPUTS));
    link.on('change', () => { for (const cb of changeListeners) cb(); });
  }
  return link;
}

/** Builds the dashboard's view from what the console has reported. */
export function sqState(values: Map<string, number>, channels: { channel: number; name: string }[], scene: number | null): Omit<MixerState, 'health'> {
  const muted = (lsb: number) => values.get(key(MUTE_MSB, lsb)) === 1;
  const known = (lsb: number) => values.has(key(MUTE_MSB, lsb));
  const outputs: { name: string; muted: boolean }[] = [];
  for (let i = 0; i < BUSES; i++) {
    if (known(AUX_MUTE_LSB + i)) outputs.push({ name: `Aux ${i + 1}`, muted: muted(AUX_MUTE_LSB + i) });
  }
  for (let i = 0; i < BUSES; i++) {
    if (known(GROUP_MUTE_LSB + i)) outputs.push({ name: `Group ${i + 1}`, muted: muted(GROUP_MUTE_LSB + i) });
  }
  return {
    model: 'Allen & Heath SQ',
    channels: channels
      .filter((c) => c.channel >= 1 && c.channel <= SQ_INPUTS)
      .map(({ channel, name }): MixerChannel => ({
        channel,
        name: name || `Ip ${channel}`,
        fader: (values.get(key(LR_LEVEL_MSB, channel - 1)) ?? 0) / 0x3fff,
        muted: muted(channel - 1),
        level: null,
      })),
    mainMuted: muted(LR_MUTE_LSB),
    outputs,
    scene,
  };
}

export async function fetchSQ(): Promise<MixerState> {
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
  return { health: 'ok', ...sqState(l.values, config.mixer.channels, l.scene) };
}
