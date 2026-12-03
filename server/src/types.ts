export type Health = 'ok' | 'warn' | 'error' | 'offline';

export interface ServicePlanItem {
  title: string;
  length: number; // seconds
  type: 'song' | 'item' | 'header' | 'media';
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
  error?: string;
}

export interface ProPresenterState {
  health: Health;
  presentation: string | null;
  slideIndex: number | null;
  slideCount: number | null;
  currentText: string | null;
  nextText: string | null;
  timers: { name: string; time: string }[];
  error?: string;
}

export interface MixerChannel {
  channel: number;
  name: string;
  fader: number; // 0..1
  muted: boolean;
  level: number | null; // 0..1 meter, null = console doesn't expose metering
}

export interface MixerState {
  health: Health;
  model: string | null;
  channels: MixerChannel[];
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
}
