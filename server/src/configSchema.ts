/** Settings shape, defaults and validation. No Node imports, so the browser demo can share it. */

export type MixerType = 'sq' | 'x32' | 'none';

export interface ChurchConfig {
  church: { name: string; shortName: string; logo: string; accentColor: string; timezone: string; tvPageChange: 'roll' | 'glide' | 'fade' };
  planningCenter: { serviceTypeId: string };
  propresenter: { host: string; port: number };
  mixer: {
    type: MixerType;
    host: string;
    port: number | null; // null = driver default
    midiChannel: number; // SQ only, 1-16
    channels: { channel: number; name: string }[]; // which channels to show, and their labels
    /** SQ only: the console's NRPN Fader Law (Utility > General > MIDI), for showing dB. */
    faderLaw: 'linear' | 'audio';
    /** SQ only: DCAs (1-8) and monitor mixes (Aux 1-12) to show, and mute group (1-8) names. */
    dcas: { number: number; name: string }[];
    auxes: { number: number; name: string }[];
    muteGroups: { number: number; name: string }[];
  };
  /** Mics with a receiver are polled over the network; mics without one are listed as not monitored. */
  mics: { name: string; receiver: string; channel: number | null }[];
}

export const defaults: ChurchConfig = {
  church: { name: 'Church Dashboard', shortName: 'Production', logo: '', accentColor: '#4f8cff', timezone: '', tvPageChange: 'roll' },
  planningCenter: { serviceTypeId: '' },
  propresenter: { host: '', port: 50001 },
  mixer: { type: 'none', host: '', port: null, midiChannel: 1, channels: [], faderLaw: 'linear', dcas: [], auxes: [], muteGroups: [] },
  mics: [],
};

// ---------- validation ----------

/** [{ number, name }] with numbers 1..max, each number once, in number order. */
function numbered(v: unknown, max: number): { number: number; name: string }[] {
  const seen = new Set<number>();
  return arr(v)
    .map((x) => ({ number: int(obj(x).number, 1, max), name: str(obj(x).name, 40) }))
    .filter((x): x is { number: number; name: string } => x.number !== null && !seen.has(x.number) && !!seen.add(x.number))
    .sort((a, b) => a.number - b.number);
}

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max ? n : null;
};
const host = (v: unknown) => {
  const s = str(v, 253);
  return /^[a-zA-Z0-9.\-:]*$/.test(s) ? s : '';
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Coerces untrusted input (a file, or the settings page) into a valid ChurchConfig. */
export function sanitizeConfig(input: unknown): ChurchConfig {
  const raw = obj(input);
  const c = obj(raw.church), pc = obj(raw.planningCenter), pp = obj(raw.propresenter), mx = obj(raw.mixer);
  const color = str(c.accentColor, 7);
  const type = str(mx.type);
  return {
    church: {
      name: str(c.name, 80) || defaults.church.name,
      shortName: str(c.shortName, 40) || defaults.church.shortName,
      logo: str(c.logo, 200).replace(/\.\.+/g, ''),
      accentColor: /^#[0-9a-fA-F]{6}$/.test(color) ? color : defaults.church.accentColor,
      // How a TV card that doesn't fit moves: a slow roll like credits, a page glide, or a page fade.
      tvPageChange: (['roll', 'glide', 'fade'] as const).find((m) => m === str(c.tvPageChange)) ?? 'roll',
      timezone: str(c.timezone, 64),
    },
    planningCenter: { serviceTypeId: str(pc.serviceTypeId, 20).replace(/\D/g, '') },
    propresenter: { host: host(pp.host), port: int(pp.port, 1, 65535) ?? defaults.propresenter.port },
    mixer: {
      type: type === 'sq' || type === 'x32' ? type : 'none',
      host: host(mx.host),
      port: int(mx.port, 1, 65535),
      midiChannel: int(mx.midiChannel, 1, 16) ?? 1,
      channels: arr(mx.channels)
        .map((ch) => ({ channel: int(obj(ch).channel, 1, 128), name: str(obj(ch).name, 40) }))
        .filter((ch): ch is { channel: number; name: string } => ch.channel !== null)
        .slice(0, 128),
      faderLaw: str(mx.faderLaw) === 'audio' ? 'audio' : 'linear',
      dcas: numbered(mx.dcas, 8),
      auxes: numbered(mx.auxes, 12),
      muteGroups: numbered(mx.muteGroups, 8),
    },
    mics: arr(raw.mics)
      .map((m) => {
        const receiver = host(obj(m).receiver);
        return { name: str(obj(m).name, 40), receiver, channel: receiver ? int(obj(m).channel, 1, 8) ?? 1 : null };
      })
      .filter((m) => m.name)
      .slice(0, 64),
  };
}

