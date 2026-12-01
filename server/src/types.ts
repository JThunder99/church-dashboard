export type Health = 'ok' | 'warn' | 'error' | 'offline';

export interface ServicePlanItem {
  title: string;
  length: number; // seconds
  type: 'song' | 'item' | 'header' | 'media';
}

export interface PlanningCenterState {
  health: Health;
  planTitle: string;
  serviceDate: string | null;
  items: ServicePlanItem[];
  team: { name: string; position: string; status: 'C' | 'U' | 'D' }[];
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
  level: number; // 0..1 meter
}

export interface MixerState {
  health: Health;
  model: string | null;
  channels: MixerChannel[];
  error?: string;
}

export interface MicState {
  receiver: string;
  channel: number;
  name: string;
  battery: number | null; // 0..5 bars, null = unknown
  rf: number; // 0..5
  audio: number; // 0..1
  muted: boolean;
}

export interface MicsState {
  health: Health;
  mics: MicState[];
  error?: string;
}

export interface DashboardState {
  updatedAt: string;
  mock: boolean;
  planningCenter: PlanningCenterState;
  propresenter: ProPresenterState;
  mixer: MixerState;
  mics: MicsState;
}
