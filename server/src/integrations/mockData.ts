import type { ChurchConfig } from '../configSchema.js';
import type { DashboardState, PlanOption, PlanSelection, PlanTeam, ServicePlanItem } from '../types.js';
import { choosePlan } from '../planChoice.js';

const sundayItems: ServicePlanItem[] = [
  { id: 'h1', title: 'Pre-Service', length: 0, type: 'header' },
  { id: 'i1', title: 'Countdown Video', length: 300, type: 'media', position: 'pre', notes: [{ category: 'Video', content: 'Start at 9:25, audio from ProPresenter' }] },
  { id: 'h2', title: 'Worship', length: 0, type: 'header' },
  { id: 'i2', title: 'Great Is Thy Faithfulness', length: 270, type: 'song', key: 'D', arrangement: 'Hymn', bpm: 72, meter: '3/4', notes: [{ category: 'Audio', content: 'Acoustic intro, full band at verse 2' }] },
  { id: 'i3', title: 'Build My Life', length: 330, type: 'song', key: 'G', arrangement: 'Default', bpm: 70, meter: '4/4', notes: [{ category: 'Lighting', content: 'Haze on, warm wash for bridge' }] },
  { id: 'i4', title: 'Welcome & Announcements', length: 240, type: 'item', description: 'Pastor Johnny', notes: [{ category: 'Audio', content: 'Pastor HH mic' }] },
  { id: 'h3', title: 'Message', length: 0, type: 'header' },
  { id: 'i5', title: 'Message', length: 2100, type: 'item', description: 'Philippians 4', notes: [{ category: 'Video', content: 'Sermon notes slides in ProPresenter' }] },
  { id: 'i6', title: 'Doxology', length: 150, type: 'song', key: 'G', bpm: 80, meter: '4/4' },
  { id: 'i7', title: 'Benediction', length: 60, type: 'item' },
];
const lyrics = ['Great is Thy faithfulness', 'O God my Father', 'There is no shadow of turning with Thee', 'Thou changest not', 'Thy compassions they fail not'];

/**
 * Fake data for development away from the church network. Channel and mic names come from
 * church.config.json when present, so a workbench config previews that church's real layout.
 */
/** Next given weekday (0 = Sunday) at a wall-clock time, today included, e.g. "2026-12-09T19:00:00". */
function next(weekday: number, time: string, weeksLater = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + ((weekday - d.getDay() + 7) % 7) + 7 * weeksLater);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${time}:00`;
}

/** A slide picture for mock mode: the lyric on a dark background, as an SVG data URL. */
function slideImage(text: string, bg = '#000'): string {
  const esc = text.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`).toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="${bg}"/>`
    + `<text x="160" y="94" fill="#fff" font-family="Helvetica,Arial,sans-serif" font-size="15" font-weight="700" text-anchor="middle">${esc}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const mockGroups = [
  { name: 'Verse 1', color: 'rgb(0 119 204)' },
  { name: 'Verse 1', color: 'rgb(0 119 204)' },
  { name: 'Chorus', color: 'rgb(204 0 85)' },
  { name: 'Chorus', color: 'rgb(204 0 85)' },
  { name: 'Bridge', color: 'rgb(119 68 204)' },
];

/** Sample upcoming plans from two service types, soonest first. */
export function mockPlans(): PlanOption[] {
  return [
    { serviceTypeId: '1', serviceTypeName: 'Sunday Morning', planId: '101', title: 'Sunday Morning (sample plan)', date: next(0, '09:30') },
    { serviceTypeId: '2', serviceTypeName: 'Wednesday Night', planId: '201', title: 'Wednesday Night (sample plan)', date: next(3, '19:00') },
    { serviceTypeId: '1', serviceTypeName: 'Sunday Morning', planId: '102', title: 'Sunday Morning (sample plan)', date: next(0, '09:30', 1) },
    { serviceTypeId: '2', serviceTypeName: 'Wednesday Night', planId: '202', title: 'Wednesday Night (sample plan)', date: next(3, '19:00', 1) },
  ].sort((a, b) => a.date.localeCompare(b.date));
}

const wednesdayTeams: PlanTeam[] = [
  {
    name: 'Worship',
    time: null,
    members: [
      { name: 'Sam Lee', position: 'Worship Leader', status: 'C' },
      { name: 'Drew Hayes', position: 'Acoustic Guitar', status: 'U' },
    ],
  },
  {
    name: 'Production',
    time: null,
    members: [
      { name: 'Taylor Quinn', position: 'Sound', status: 'C' },
      { name: 'Riley Brooks', position: 'ProPresenter', status: 'C' },
    ],
  },
];

export function buildMockState(config: ChurchConfig, tick: number, selection: PlanSelection = null): Omit<DashboardState, 'updatedAt' | 'mock'> {
  const wave = (i: number) => Math.max(0, Math.min(1, 0.5 + 0.4 * Math.sin(tick / 3 + i)));
  const slide = tick % lyrics.length;

  const channels = config.mixer.channels.length
    ? config.mixer.channels
    : ['Pastor', 'Worship Leader', 'BGV 1', 'BGV 2', 'Acoustic', 'Keys L', 'Keys R', 'Kick'].map((name, i) => ({ channel: i + 1, name }));
  const mics = config.mics.length
    ? config.mics
    : [{ name: 'Pastor HH', receiver: 'mock' }, { name: 'Worship Leader', receiver: 'mock' }, { name: 'Lapel', receiver: 'mock' }, { name: 'Choir Overhead', receiver: '' }];
  const sq = config.mixer.type === 'sq';

  const { plan: chosen, pinned } = choosePlan(mockPlans(), selection, config.planningCenter.serviceTypeId);
  const wednesday = chosen?.serviceTypeId === '2';
  const sundayTeams: PlanTeam[] = [
        {
          name: 'Worship',
          time: '9:30 AM',
          members: [
            { name: 'Alex Rivera', position: 'Worship Leader', status: 'C' },
            { name: 'Sam Lee', position: 'Keys', status: 'C' },
            { name: 'Jamie Cole', position: 'Drums', status: 'U' },
          ],
        },
        {
          name: 'Production',
          time: '9:30 AM',
          members: [
            { name: 'Jordan Park', position: 'Front of House', status: 'C' },
            { name: 'Casey Morgan', position: 'ProPresenter', status: 'C' },
            { name: 'Riley Brooks', position: 'Camera', status: 'C' },
          ],
        },
        {
          name: 'Worship',
          time: '11:00 AM',
          members: [
            { name: 'Alex Rivera', position: 'Worship Leader', status: 'C' },
            { name: 'Sam Lee', position: 'Keys', status: 'C' },
            { name: 'Drew Hayes', position: 'Drums', status: 'U' },
          ],
        },
        {
          name: 'Production',
          time: '11:00 AM',
          members: [
            { name: 'Jordan Park', position: 'Front of House', status: 'C' },
            { name: 'Taylor Quinn', position: 'ProPresenter', status: 'C' },
            { name: 'Riley Brooks', position: 'Camera', status: 'U' },
            { name: 'Casey Morgan', position: 'ProPresenter', status: 'D', replaced: true },
          ],
        },
  ];

  return {
    planningCenter: {
      health: 'ok',
      planId: chosen?.planId,
      serviceTypeName: chosen?.serviceTypeName,
      pinned,
      planTitle: chosen?.title ?? 'No upcoming plan',
      serviceDate: chosen?.date ?? null,
      items: wednesday
        ? [
          { id: 'w1', title: 'Welcome', length: 300, type: 'item' as const },
          { id: 'w2', title: 'Build My Life', length: 330, type: 'song' as const, key: 'A', bpm: 70, meter: '4/4' },
          { id: 'w3', title: 'Bible Study', length: 1800, type: 'item' as const, notes: [{ category: 'Audio', content: 'Lapel mic' }] },
          { id: 'w4', title: 'Prayer', length: 600, type: 'item' as const },
        ]
        : sundayItems,
      serviceStarts: chosen?.date ? [{ label: wednesday ? '7:00 PM' : '9:30 AM', start: chosen.date }] : [],
      // Services LIVE: walk through the songs, a minute each, so the demo shows a live item.
      live: wednesday ? null : (() => {
        const order = ['i2', 'i3', 'i4', 'i5'];
        const n = Math.floor(tick / 60) % order.length;
        return { currentItemId: order[n], nextItemId: order[(n + 1) % order.length], startedAt: new Date(Date.now() - (tick % 60) * 1000).toISOString() };
      })(),
      teams: wednesday ? wednesdayTeams : sundayTeams,
    },
    propresenter: {
      health: 'ok',
      presentation: 'Great Is Thy Faithfulness',
      slideIndex: slide,
      slideCount: lyrics.length,
      currentText: lyrics[slide],
      nextText: lyrics[(slide + 1) % lyrics.length],
      timers: [{ name: 'Service Countdown', time: `00:${String(59 - (tick % 60)).padStart(2, '0')}:00` }],
      slides: lyrics.map((text, i) => ({
        label: i === 0 ? 'Intro' : '', text, group: mockGroups[i].name, color: mockGroups[i].color, thumb: slideImage(text),
      })),
      // The announcement video loops every 90 seconds and pauses for 5.
      media: [{
        layer: 'presentation',
        name: 'Dynamic Gradients (sample background)',
        playing: true,
        elapsed: tick % 20,
        length: 20,
        audioOnly: false,
        loops: true,
        thumb: slideImage('', '#0b3d6b'),
      }, {
        layer: 'announcement',
        name: 'Announcements (sample video)',
        playing: tick % 95 < 90,
        elapsed: Math.min(tick % 95, 90),
        length: 90,
        audioOnly: false,
        thumb: slideImage('ANNOUNCEMENTS', '#1d3a5f'),
      }],
      videoCountdown: null,
    },
    mixer: {
      health: 'ok',
      model: sq ? 'Allen & Heath SQ (mock)' : 'X32 (mock)',
      channels: channels.map(({ channel, name }, i) => ({
        channel, name, fader: 0.6 + (i % 3) * 0.1, muted: i === 3, level: sq ? null : i === 3 ? 0 : wave(i), db: [-12, -5.5, 0][i % 3],
      })),
      scene: 4,
      dcas: [
        { number: 1, name: 'Band', fader: 0.93, db: 0, muted: false },
        { number: 2, name: 'Vocals', fader: 0.9, db: -2.5, muted: false },
        { number: 3, name: 'Pastor', fader: 0.93, db: 0, muted: false },
      ],
      // Every 40 seconds, mute group 1 turns on for 8 seconds to show the warning.
      mutedDcas: [],
      activeMuteGroups: tick % 40 < 8 ? ['Mute group 1 Band'] : [],
      mixes: [3, 4].map((aux) => ({
        number: aux,
        name: aux === 3 ? 'Shanna IEM' : 'Drums IEM',
        master: { number: aux, name: aux === 3 ? 'Shanna IEM' : 'Drums IEM', fader: 0.9, db: -2, muted: false },
        sends: channels.map(({ channel, name }, i) => ({
          number: channel, name, fader: 0.5 + ((i + aux) % 4) * 0.12, db: [-20, -10, -4, 0][(i + aux) % 4], muted: i === 3,
        })),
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
