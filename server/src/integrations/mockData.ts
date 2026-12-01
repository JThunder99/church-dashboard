import type { ChurchConfig } from '../configSchema.js';
import type { DashboardState } from '../types.js';

const plan = ['Welcome', 'Song: Great Is Thy Faithfulness', 'Song: Build My Life', 'Announcements', 'Message', 'Song: Doxology', 'Benediction'];
const lyrics = ['Great is Thy faithfulness', 'O God my Father', 'There is no shadow of turning with Thee', 'Thou changest not', 'Thy compassions they fail not'];

/**
 * Fake data for development away from the church network. Channel and mic names come from
 * church.config.json when present, so a workbench config previews that church's real layout.
 */
export function buildMockState(config: ChurchConfig, tick: number): Omit<DashboardState, 'updatedAt' | 'mock'> {
  const wave = (i: number) => Math.max(0, Math.min(1, 0.5 + 0.4 * Math.sin(tick / 3 + i)));
  const slide = tick % lyrics.length;

  const channels = config.mixer.channels.length
    ? config.mixer.channels
    : ['Pastor', 'Worship Leader', 'BGV 1', 'BGV 2', 'Acoustic', 'Keys L', 'Keys R', 'Kick'].map((name, i) => ({ channel: i + 1, name }));
  const mics = config.mics.length
    ? config.mics
    : [{ name: 'Pastor HH', receiver: 'mock' }, { name: 'Worship Leader', receiver: 'mock' }, { name: 'Lapel', receiver: 'mock' }, { name: 'Choir Overhead', receiver: '' }];
  const sq = config.mixer.type === 'sq';

  return {
    planningCenter: {
      health: 'ok',
      planTitle: 'Sunday Morning (sample plan)',
      serviceDate: new Date(Date.now() + 5 * 864e5).toISOString(),
      items: plan.map((title) => ({ title, length: 300, type: title.startsWith('Song') ? 'song' : 'item' })),
      team: [
        { name: 'Alex Rivera', position: 'Worship Leader', status: 'C' },
        { name: 'Sam Lee', position: 'Keys', status: 'C' },
        { name: 'Jordan Park', position: 'Front of House', status: 'U' },
        { name: 'Casey Morgan', position: 'ProPresenter', status: 'D' },
      ],
    },
    propresenter: {
      health: 'ok',
      presentation: 'Great Is Thy Faithfulness',
      slideIndex: slide,
      slideCount: lyrics.length,
      currentText: lyrics[slide],
      nextText: lyrics[(slide + 1) % lyrics.length],
      timers: [{ name: 'Service Countdown', time: `00:${String(59 - (tick % 60)).padStart(2, '0')}:00` }],
    },
    mixer: {
      health: 'ok',
      model: sq ? 'Allen & Heath SQ (mock)' : 'X32 (mock)',
      channels: channels.map(({ channel, name }, i) => ({
        channel, name, fader: 0.6 + (i % 3) * 0.1, muted: i === 3, level: sq ? null : i === 3 ? 0 : wave(i),
      })),
    },
    mics: {
      health: 'warn',
      mics: mics.map((m, i) => m.receiver
        ? { monitored: true, receiver: m.receiver, channel: ('channel' in m && m.channel) || 1, name: m.name, battery: i === 2 ? 1 : 4, rf: 4, audio: wave(i), muted: false }
        : { monitored: false, receiver: null, channel: null, name: m.name, battery: null, rf: null, audio: null, muted: null }),
    },
  };
}
