import type { DashboardState } from '../types.js';

let tick = 0;
const songs = ['Welcome', 'Song: Great Is Thy Faithfulness', 'Song: Build My Life', 'Announcements', 'Message', 'Song: Doxology', 'Benediction'];
const lyrics = ['Great is Thy faithfulness', 'O God my Father', 'There is no shadow of turning with Thee', 'Thou changest not', 'Thy compassions they fail not'];

/** Realistic fake data so the dashboard can be developed away from the church network. */
export function mockState(): Omit<DashboardState, 'updatedAt' | 'mock'> {
  tick++;
  const wave = (i: number) => Math.max(0, Math.min(1, 0.5 + 0.4 * Math.sin(tick / 3 + i)));
  const slide = tick % lyrics.length;
  return {
    planningCenter: {
      health: 'ok',
      planTitle: 'Sunday Morning — Advent Week 1',
      serviceDate: new Date(Date.now() + 5 * 864e5).toISOString(),
      items: songs.map((title) => ({ title, length: 300, type: title.startsWith('Song') ? 'song' : 'item' })),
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
      model: 'X32 (mock)',
      channels: ['Pastor', 'WL Vox', 'BGV 1', 'BGV 2', 'Ac Gtr', 'Keys L', 'Keys R', 'Kick'].map((name, i) => ({
        channel: i + 1, name, fader: 0.75, muted: i === 3, level: i === 3 ? 0 : wave(i),
      })),
    },
    mics: {
      health: 'warn',
      mics: ['Pastor HH', 'WL Vox', 'BGV 1', 'Lapel'].map((name, i) => ({
        receiver: 'mock', channel: i + 1, name, battery: i === 3 ? 1 : 4, rf: 4, audio: wave(i), muted: false,
      })),
    },
  };
}
