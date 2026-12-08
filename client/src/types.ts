export type EventStatus = 'DRAFT' | 'READY' | 'RUNNING' | 'PAUSED' | 'ENDED';

export type EventDisplayStatus =
  | 'REGISTRATION OPEN'
  | 'UPCOMING'
  | 'READY TO START'
  | 'RUNNING'
  | 'PAUSED'
  | 'COMPLETED';

export type TeamState =
  | 'REGISTERED'
  | 'UNLOCK_ACTIVE'
  | 'BINGO_SEQUENTIAL'
  | 'CHECKPOINT_WAIT'
  | 'BINGO_OPEN'
  | 'CHECKPOINT_2_WAIT'
  | 'REVEAL_ACTIVE'
  | 'FINISHED'
  | 'ELIMINATED'
  | 'EXPIRED';

export interface DossierAttemptItem {
  id: string;
  submittedAnswer: string;
  isCorrect: boolean;
  createdAt: string;
}

export interface DossierItem {
  id: string;
  order: number;
  unlocked: boolean;
  isCurrent: boolean;
  title: string;
  dossierTag: string;
  prompt: string;
  hint?: string | null;
  solved: boolean;
  solvedAt: string | null;
  revealedChar: string | null;
  attemptsUsed: number;
  maxRetries: number;
  attempts: DossierAttemptItem[];
}

export interface GridTaskItem {
  id: string;
  code: string;
  category: 'TECHNICAL' | 'FUN';
  cellIndex: number;
  sequentialOrder: number | null;
  validationType: 'TEXT' | 'NUMERIC' | 'MCQ' | 'PHYSICAL';
  status: 'LOCKED' | 'AVAILABLE' | 'PENDING_VERIFICATION' | 'COMPLETED';
  inProgress?: boolean;
  qrEligible?: boolean;
  title: string;
  prompt: string | null;
  codeSnippet: string | null;
  imageUrl: string | null;
  options: string[];
  station: { id: string; code: string; name: string; location: string } | null;
  attemptsUsed: number;
  maxRetries: number;
  completedAt: string | null;
  completedByType: string | null;
  hasFragment: boolean;
  fragmentState: 'NONE' | 'HIDDEN' | 'SEALED' | 'UNLOCKED';
  fragmentOpaqueId: string | null;
}

export interface FragmentItem {
  opaqueId: string;
  isFinalSealed: boolean;
  unlockedAt: string;
  taskCode: string | null;
}

export interface PuzzlePlacement {
  slotIndex: number;
  opaqueId: string;
  rotationDeg: number;
  mirrorH: boolean;
  mirrorV: boolean;
}

export interface ScheduleSlot {
  time: string;
  activity: string;
  notes: string;
}

export interface BrandingConfig {
  title: string;
  tagline: string;
  supportingTagline: string;
  subtitle: string;
  institution: string;
  department: string;
  association: string;
  eventDate: string;
  startTime: string;
  scheduleSummary: string;
  venue: string;
  workingVenueNote: string;
  coordinator: string;
  incidentBriefing: string;
  rulesSummary: string[];
  timezone: string;
  schedule: ScheduleSlot[];
}

export interface Checkpoint2Policy {
  enabled: boolean;
  triggerMode: 'ON_25_COMPLETE' | 'ADMIN_CUTOFF';
  rankingRule: 'ELAPSED_TIME_25' | 'TASKS_THEN_TIME' | 'POINTS';
  eliminationCount: number;
  approvedByOrganizer: boolean;
}

export interface PenaltyPolicyConfig {
  tabSwitchPenaltyPoints: number;
  questionRetryPenaltyPoints: number;
  maxTabWarnings: number;
  allowNegativeScore: boolean;
  penaltiesAffectPublicPoints: boolean;
  tabMonitoringEnabled: boolean;
  applyRetryPenaltyInRound1: boolean;
  applyRetryPenaltyInRound2: boolean;
  publicShowWarningCount: boolean;
  penaltyPolicyConfirmed: boolean;
}

export interface ViolationFeedItem {
  id: string;
  kind: 'TAB_SWITCH' | 'QUESTION_RETRY';
  teamId: string;
  teamName: string;
  teamCode: string;
  incident: string;
  warningLabel: string;
  warningNumber: number | null;
  pointsDelta: number;
  previousScore: number;
  newScore: number;
  teamState: string;
  eliminationReason: string | null;
  createdAt: string;
}

export interface EventViolationsSnapshot {
  kpis: {
    totalTabWarnings: number;
    teamsWith1Warning: number;
    teamsWith2Warnings: number;
    teamsEliminatedByWarnings: number;
    totalQuestionRetries: number;
    totalPointsDeducted: number;
  };
  feed: ViolationFeedItem[];
}

export interface TeamDisciplinaryHistory {
  tabWarningCount: number;
  maxTabWarnings: number;
  retryCount: number;
  pointsDeducted: number;
  currentPoints: number;
  state: string;
  eliminationReason: string | null;
  eliminatedAt: string | null;
  incidents: ViolationFeedItem[];
}

export interface TeamFullState {
  serverTime: string;
  event: {
    id: string;
    name: string;
    isDemo?: boolean;
    status: EventStatus;
    displayStatus?: EventDisplayStatus;
    countdownToStartMs?: number;
    checkpointStatus: 'OPEN' | 'FINALIZED';
    checkpoint2Status: 'OPEN' | 'FINALIZED';
    startedAt: string | null;
    pausedAt: string | null;
    totalPausedMs?: number;
    remainingMs: number;
    elapsedMs: number;
    checkpointDeadlineAt: string | null;
    winner: {
      teamId: string;
      teamName: string;
      wonAt: string;
      confirmedByHost?: boolean;
    } | null;
    branding: BrandingConfig;
    timers: {
      totalDurationMinutes: number;
      checkpointDeadlineMinutes: number;
      round1LabelDurationMin: number;
      round2LabelDurationMin: number;
      round3LabelDurationMin: number;
      scheduledStartAt: string | null;
    };
    gameplay: {
      allowFragmentRotation: boolean;
      stopSubmissionsAfterWinner: boolean;
      eliminationCount: number;
      winnerPolicyMode: 'DIGITAL_FIRST_VALID' | 'HOST_CONFIRMED_VERBAL';
      checkpoint2: Checkpoint2Policy;
      penalties?: PenaltyPolicyConfig;
    };
    feedbackConfig: {
      enabled: boolean;
      mandatory: boolean;
      title: string;
      questions: Array<{ id: string; label: string; type: 'rating' | 'text'; required: boolean }>;
    };
    scoringMode: 'OFFICIAL_SRS' | 'POINTS_BASED';
    techWarzEnabled: boolean;
  };
  team: {
    id: string;
    teamCode: string;
    name: string;
    state: TeamState;
    members: string[];
    unlockSetNumber?: number;
    round1Ready?: boolean;
    round1ReadyAt?: string | null;
    loggedInAt?: string | null;
    lastActivityAt?: string | null;
    presence?: 'ONLINE' | 'RECONNECTING' | 'OFFLINE';
    unlockCompletedAt: string | null;
    checkpointReachedAt: string | null;
    checkpointRank: number | null;
    provisionalRank: number | null;
    qualificationStatus: 'PENDING' | 'QUALIFIED' | 'ELIMINATED';
    checkpoint2ReachedAt: string | null;
    checkpoint2Rank: number | null;
    provisionalCp2Rank: number | null;
    checkpoint2Status: 'PENDING' | 'QUALIFIED' | 'ELIMINATED';
    tabWarningCount?: number;
    maxTabWarnings?: number;
    penaltiesDeducted?: number;
    eliminationReason?: string | null;
    eliminatedAt?: string | null;
    finishedAt: string | null;
    points: number;
    feedbackSubmitted: boolean;
    completedTasksCount: number;
    completedTechCount: number;
    completedFunCount: number;
    fragmentsCount: number;
  };
  round1: {
    dossiers: DossierItem[];
    currentQuestionOrder: number;
    allSolved: boolean;
  };
  round2: {
    unlocked: boolean;
    tasks: GridTaskItem[];
  };
  round3: {
    unlocked: boolean;
    fragments: FragmentItem[];
    placements: PuzzlePlacement[];
  };
}

export interface LeaderboardApprovalItem {
  taskCode: string;
  taskTitle: string;
  approvedAt: string;
  stationName: string | null;
}

export interface LeaderboardPayload {
  serverTime: string;
  visible: boolean;
  event: {
    id: string;
    name: string;
    isDemo?: boolean;
    status: EventStatus;
    displayStatus?: EventDisplayStatus;
    countdownToStartMs?: number;
    checkpointStatus: 'OPEN' | 'FINALIZED';
    checkpoint2Status: 'OPEN' | 'FINALIZED';
    checkpoint2Enabled: boolean;
    startedAt: string | null;
    pausedAt?: string | null;
    totalPausedMs?: number;
    totalDurationMinutes?: number;
    elapsedMs?: number;
    remainingMs: number;
    scheduledStartAt?: string | null;
    publicShowWarningCount?: boolean;
    scoringMode: 'OFFICIAL_SRS' | 'POINTS_BASED';
    branding: {
      title: string;
      tagline: string;
      supportingTagline: string;
      subtitle: string;
      department: string;
      association: string;
      venue: string;
    };
  };
  winner: {
    teamId: string;
    teamName: string;
    wonAt: string;
    elapsedMs: number;
    confirmedByHost: boolean;
  } | null;
  teams: Array<{
    rank: number;
    teamId: string;
    teamName: string;
    state: TeamState;
    currentRound: string;
    unlockCompleted: number;
    tasksCompleted: number;
    techCompleted: number;
    funCompleted: number;
    fragmentsCount: number;
    puzzleStatus: 'LOCKED' | 'UNLOCKED' | 'IN_PROGRESS' | 'COMPLETED';
    progressPct: number;
    points: number;
    qualificationStatus: 'PENDING' | 'QUALIFIED' | 'ELIMINATED';
    checkpoint2Status: 'PENDING' | 'QUALIFIED' | 'ELIMINATED';
    checkpointElapsedMs: number | null;
    checkpointRank: number | null;
    checkpoint2Rank: number | null;
    tabWarningCount?: number;
    eliminationReason?: string | null;
    finishedAt: string | null;
    isWinner: boolean;
    approvalHistory: LeaderboardApprovalItem[];
  }>;
  recentQrScans: Array<{
    id: string;
    teamName: string;
    taskCode: string;
    taskTitle: string;
    stationName: string | null;
    scannedAt: string;
  }>;
  recentActivity: Array<{
    id: string;
    eventType: string;
    summary: string;
    createdAt: string;
    teamName: string | null;
  }>;
}

export interface LiveTeamMonitorEntry {
  teamId: string;
  teamCode: string;
  name: string;
  leaderEmail: string | null;
  members: string[];
  state: TeamState;
  currentRound: string;
  unlockSetNumber: number;
  hasLoggedIn: boolean;
  loggedInAt: string | null;
  presence: 'ONLINE' | 'RECONNECTING' | 'OFFLINE';
  online: boolean;
  activeSessionCount: number;
  liveWsCount: number;
  round1Ready: boolean;
  round1ReadyAt: string | null;
  readinessStatus: string;
  unlockCompletedCount: number;
  tasksCompletedCount: number;
  techCompletedCount: number;
  funCompletedCount: number;
  fragmentsCount: number;
  totalProgressPct: number;
  points: number;
  tabWarningCount?: number;
  penaltiesDeducted?: number;
  eliminationReason?: string | null;
  checkpointReachedAt: string | null;
  checkpointElapsedMs: number | null;
  checkpointRank: number | null;
  qualificationStatus: string;
  checkpoint2ReachedAt: string | null;
  checkpoint2ElapsedMs: number | null;
  checkpoint2Rank: number | null;
  checkpoint2Status: string;
  finishedAt: string | null;
  lastHeartbeatAt: string | null;
  lastActivityAt: string | null;
}

export interface LiveTeamMonitorPayload {
  serverTime: string;
  event: {
    id: string;
    isDemo?: boolean;
    status: EventStatus;
    displayStatus: EventDisplayStatus;
    countdownToStartMs: number;
    checkpointStatus: 'OPEN' | 'FINALIZED';
    checkpoint2Status: 'OPEN' | 'FINALIZED';
  };
  summary: {
    totalRegistered: number;
    loggedIn: number;
    online: number;
    reconnecting: number;
    ready: number;
    offline: number;
    notLoggedIn: number;
  };
  teams: LiveTeamMonitorEntry[];
}
