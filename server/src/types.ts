export type Health = 'ok' | 'warn' | 'error' | 'offline';

export interface ServicePlanItem {
  id?: string;
  title: string;
  length: number; // seconds
  type: 'song' | 'item' | 'header' | 'media';
  /** Song key (e.g. "G"), arrangement and tempo, when Planning Center has them. */
  key?: string | null;
  arrangement?: string | null;
  bpm?: number | null;
  meter?: string | null;
  description?: string | null;
  /** 'pre' | 'during' | 'post' service. */
  position?: string | null;
  notes?: { category: string; content: string }[];
}

/** Services LIVE: the item being run now, and when it started. */
export interface PlanLive {
  currentItemId: string | null;
  nextItemId: string | null;
  /** ISO time the current item went live (from Planning Center's clock). */
  startedAt: string | null;
}

export interface TeamMember {
  name: string;
  position: string;
  status: 'C' | 'U' | 'D'; // confirmed, unconfirmed, declined
  /** Declined, and someone else fills the same position at this service time: not counted. */
  replaced?: boolean;
}

export interface PlanTeam {
  name: string;
  /** Service time this group serves (e.g. "9:30 AM"); null when the plan has a single service time. */
  time: string | null;
  members: TeamMember[];
}

export interface PlanningCenterState {
  health: Health;
  planTitle: string;
  serviceDate: string | null; // local wall-clock time, no time zone (e.g. 2026-12-06T09:30:00)
  items: ServicePlanItem[];
  /** People scheduled on this plan, grouped by service time, then team (in the church's team order). */
  teams: PlanTeam[];
  /** Start of each service time, local wall-clock (e.g. 2026-12-09T18:30:00), soonest first. */
  serviceStarts?: { label: string; start: string }[];
  live?: PlanLive | null;
  /** The plan shown, and whether someone picked it from the plan menu (otherwise the next service). */
  planId?: string;
  serviceTypeId?: string;
  serviceTypeName?: string;
  pinned?: boolean;
  error?: string;
}

/** An upcoming plan the dashboard can show, offered in the plan menu. */
export interface PlanOption {
  serviceTypeId: string;
  serviceTypeName: string;
  planId: string;
  title: string;
  date: string | null; // local wall-clock time, like PlanningCenterState.serviceDate
}

/** A plan picked from the plan menu; null means automatic (the next service). */
export type PlanSelection = { serviceTypeId: string; planId: string } | null;

export interface PlansResponse {
  selection: PlanSelection;
  options: PlanOption[];
  error?: string;
}

export interface ProPresenterState {
  health: Health;
  presentation: string | null;
  /** The presentation's selected arrangement (e.g. "Full Song"); slides follow its order. */
  arrangement?: string | null;
  slideIndex: number | null;
  slideCount: number | null;
  currentText: string | null;
  nextText: string | null;
  timers: { name: string; time: string }[];
  /** Every slide of the active presentation, in order (thumbnails, labels, group colors). */
  slides?: ProSlide[];
  /** Media loaded on ProPresenter's layers (video, announcement, audio). */
  media?: MediaPlayback[];
  /** ProPresenter's own video countdown (time left in the playing video), e.g. "00:01:23". */
  videoCountdown?: string | null;
  /** Whether ProPresenter's instant update feed is connected (otherwise it's checked every second). */
  streaming?: boolean;
  error?: string;
}

export interface ProSlide {
  label: string;
  text: string;
  group: string;
  color: string | null; // CSS color of the slide's group
  thumb: string | null; // image URL
}

export interface MediaPlayback {
  layer: 'presentation' | 'announcement' | 'audio';
  name: string;
  playing: boolean;
  /** Seconds played and total length (null when ProPresenter doesn't say). */
  elapsed: number | null;
  length: number | null;
  audioOnly: boolean;
  /** Seen restarting from the beginning on its own (ProPresenter doesn't say whether media loops). */
  loops?: boolean;
  thumb: string | null;
}

export interface MixerChannel {
  channel: number;
  name: string;
  fader: number; // 0..1
  muted: boolean;
  level: number | null; // 0..1 meter, null = console doesn't expose metering
  /** Fader in dB (-999 = fully down), when the console's scale is known. */
  db?: number | null;
}

/** A level the dashboard shows: a DCA, a monitor mix's send or master. */
export interface MixerLevel {
  number: number;
  name: string;
  fader: number; // 0..1
  db: number | null;
  muted: boolean;
}

/** A monitor mix (SQ aux): its master and each shown channel's send into it. */
export interface MonitorMix {
  number: number;
  name: string;
  master: MixerLevel;
  sends: MixerLevel[]; // number = input channel
}

export interface MixerState {
  health: Health;
  model: string | null;
  channels: MixerChannel[];
  /** Main mix muted: the dashboard shows a full-width warning. */
  mainMuted?: boolean;
  /** Output buses (monitor mixes, groups) and whether each is muted. */
  outputs?: { name: string; muted: boolean }[];
  /** Last scene recalled on the console, if it announced one. */
  scene?: number | null;
  /** DCAs chosen in Settings, and any muted DCA or active mute group (they silence channels). */
  dcas?: MixerLevel[];
  mutedDcas?: string[];
  activeMuteGroups?: string[];
  mixes?: MonitorMix[];
  error?: string;
}

export interface MicState {
  monitored: boolean; // false = not networked, listed for reference only
  receiver: string | null;
  channel: number | null;
  name: string;
  battery: number | null; // 0..5 bars, null = unknown
  rf: number | null; // 0..5
  audio: number | null; // 0..1
  muted: boolean | null;
}

export interface MicsState {
  health: Health;
  mics: MicState[];
  error?: string;
}

export interface DashboardState {
  updatedAt: string;
  mock: boolean;
  /** Changes when the server is updated with a new web app; open pages reload to pick it up. */
  webBuild?: string;
  planningCenter: PlanningCenterState;
  propresenter: ProPresenterState;
  mixer: MixerState;
  mics: MicsState;
}

export interface AppInfo {
  managed: boolean; // true when running inside the Mac app (in-app updates available)
  version: string;
  build: number | null;
  channel: 'stable' | 'testing';
  state: 'idle' | 'checking' | 'downloading' | 'installing' | 'error';
  available?: { version: string; build: number; notesUrl?: string };
  lastChecked?: string;
  error?: string;
}

export interface Branding {
  name: string;
  shortName: string;
  accentColor: string;
  logoUrl: string | null;
  /** TV layout: how a card that doesn't fit moves to its next page. */
  tvPageChange?: 'roll' | 'glide' | 'fade';
}
