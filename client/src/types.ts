export type RunStatus = 'PREPARED' | 'RUNNING' | 'PAUSED' | 'COMPLETED' | 'ARCHIVED';

export type TeamStage =
  | 'UNLOCK'
  | 'SEQUENTIAL'
  | 'CP1_WAIT'
  | 'OPEN'
  | 'CHECKPOINT_2_COMPLETE'
  | 'REVEAL'
  | 'FINISHED'
  | 'ELIMINATED'
  | 'EXPIRED';

export interface BrandConfig {
  name: string;
  tagline: string;
  supportingTagline: string;
  subtitle: string;
  venue: string;
  schedule: string;
  institution: string;
  department: string;
  host: string;
}

export interface AwardEntry {
  team: string;
  name: string;
  rank: number;
  at: number;
  posterVersion?: string | null;
}

export interface PublicEventCurrent {
  runId: string;
  shortCode: string;
  status: RunStatus;
  event: BrandConfig;
  startedAt: number | null;
  pausedAt: number | null;
  pausedMs: number;
  cp1: boolean;
  cp2: boolean;
  cp2Started: number | null;
  cp2StartedAt: number | null;
  posterVersion: string | null;
  awards: AwardEntry[];
  policySummary?: {
    cp1ElimCount: number;
    cp2ElimCount: number;
    tabSwitchPenaltyPoints: number;
    maxTabWarnings: number;
    qrMs: number;
    showPublicLeaderboard?: boolean;
  };
  updatedAt?: number;
}

export interface Round1DossierState {
  id: string;
  order: number;
  unlocked: boolean;
  isCurrent: boolean;
  solved: boolean;
  char: string | null;
  prompt: string | null;
  hint?: string | null;
}

export interface GridTaskState {
  id: string;
  index: number;
  category: 'TECHNICAL' | 'FUN';
  sequentialOrder: number | null;
  validationType: 'TEXT' | 'PHYSICAL';
  status: 'LOCKED' | 'AVAILABLE' | 'COMPLETED';
  title: string;
  prompt: string | null;
  code: string;
  station: string | null;
  multiline?: boolean;
  completedAt: number | null;
}

export interface TeamWorkspace {
  schema: number;
  runId: string;
  id: string;
  name: string;
  set: string;
  stationOrder?: string[];
  activeStation?: string | null;
  stage: TeamStage;
  ready: boolean;
  solved: string[];
  completed: string[];
  taskCompletedAt?: Record<string, number>;
  fragments: string[];
  board: string[];
  boardRevision: number;
  posterVersion: string | null;
  score: number;
  warnings: number;
  retries: number;
  cp1At: number | null;
  cp1Elapsed: number | null;
  cp1Rank?: number | null;
  cp2At: number | null;
  cp2Elapsed: number | null;
  cp2Rank?: number | null;
  timeBonusMs?: number;
  finishedAt: number | null;
  place: number | null;
  eliminationReason?: string | null;
  lastActivity: number | null;
  question: { id: string; prompt: string; hint?: string | null; order: number } | null;
  round1Dossiers: Round1DossierState[];
  grid: GridTaskState[];
  snapshots?: TeamSnapshotSummary[];
  teamAudit?: TeamAuditEntry[];
}

export interface TeamSnapshotSummary {
  id: string;
  team: string;
  label: string;
  at: number;
  by: string;
}

export interface TeamAuditEntry {
  id: string;
  action: string;
  uid: string;
  at: number;
  reason?: string;
  task?: string;
  delta?: number;
  previousValue?: unknown;
  newValue?: unknown;
}

export interface WarningLogEntry {
  id: string;
  team: string;
  teamName?: string;
  warningNumber: number;
  penaltyApplied: number;
  eliminated: boolean;
  at: number;
}

export interface StandingEntry {
  id: string;
  name: string;
  set?: string;
  stationOrder?: string[];
  stage: TeamStage;
  ready: boolean;
  score: number;
  warnings: number;
  retries: number;
  place: number | null;
  cp1At: number | null;
  cp1Elapsed: number | null;
  cp2At: number | null;
  cp2Elapsed: number | null;
  finishedAt: number | null;
  lastActivity: number | null;
  count: number;
  fragmentsCount: number;
  solvedCount: number;
}

export interface StaffProfile {
  uid: string;
  role: 'admin' | 'volunteer' | 'disabled';
  station: string;
  displayName?: string;
  email?: string;
}

export interface ScanLogEntry {
  id: string;
  uid: string;
  volunteerName?: string;
  at: number;
  outcome: string;
  team: string | null;
  teamName: string | null;
  task: string | null;
  taskTitle: string | null;
  station: string | null;
  revoked?: boolean;
  revokedAt?: number | null;
}

export interface RosterTeamRow {
  id: string;
  name: string;
  email: string;
  set: string;
  members?: string[];
  details?: Record<string, string>;
}

export interface AdminBankPayload {
  sets: Record<string, Array<{ id: string; prompt: string; hint?: string; answers: string[]; char: string }>>;
  technical: Array<{ id: string; title: string; prompt: string; code?: string; multiline?: boolean; answers: string[] }>;
  physical: Array<{ id: string; title: string; prompt: string; station: string; stationOrder?: number }>;
  stations: Array<{ id: string; label: string; tasks: string[] }>;
  unlockCodes: Record<string, string>;
}

export type ConnectionState = 'CONNECTED' | 'RECONNECTING' | 'OFFLINE';

export interface EventPolicyConfig {
  graceMs: number;
  qrMs: number;
  taskPoints: number;
  retryPenalty: number;
  cp1ElimCount: number;
  cp2ElimCount: number;
  tabSwitchPenaltyPoints: number;
  maxTabWarnings: number;
  maxAttempts?: number;
  showPublicLeaderboard?: boolean;
  tie: 'hold' | 'team-id';
  incomplete: 'hold' | 'rank-last';
}
