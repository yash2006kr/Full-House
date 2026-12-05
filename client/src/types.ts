export type EventStatus = 'DRAFT' | 'READY' | 'RUNNING' | 'PAUSED' | 'ENDED';

export type TeamState =
  | 'REGISTERED'
  | 'UNLOCK_ACTIVE'
  | 'BINGO_SEQUENTIAL'
  | 'CHECKPOINT_WAIT'
  | 'BINGO_OPEN'
  | 'REVEAL_ACTIVE'
  | 'FINISHED'
  | 'ELIMINATED'
  | 'EXPIRED';

export interface DossierItem {
  id: string;
  order: number;
  title: string;
  dossierTag: string;
  prompt: string;
  solved: boolean;
  solvedAt: string | null;
  revealedChar: string | null;
  attemptsUsed: number;
  maxRetries: number;
}

export interface GridTaskItem {
  id: string;
  code: string;
  category: 'TECHNICAL' | 'FUN';
  cellIndex: number;
  sequentialOrder: number | null;
  validationType: 'TEXT' | 'NUMERIC' | 'MCQ' | 'PHYSICAL';
  status: 'LOCKED' | 'AVAILABLE' | 'PENDING_VERIFICATION' | 'COMPLETED';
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

export interface BrandingConfig {
  title: string;
  subtitle: string;
  department: string;
  association: string;
  eventDate: string;
  coordinator: string;
  incidentBriefing: string;
  rulesSummary: string[];
  timezone: string;
}

export interface TeamFullState {
  serverTime: string;
  event: {
    id: string;
    name: string;
    status: EventStatus;
    checkpointStatus: 'OPEN' | 'FINALIZED';
    startedAt: string | null;
    pausedAt: string | null;
    remainingMs: number;
    elapsedMs: number;
    checkpointDeadlineAt: string | null;
    winner: { teamId: string; teamName: string; wonAt: string } | null;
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
    unlockCompletedAt: string | null;
    checkpointReachedAt: string | null;
    checkpointRank: number | null;
    provisionalRank: number | null;
    qualificationStatus: 'PENDING' | 'QUALIFIED' | 'ELIMINATED';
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

export interface LeaderboardPayload {
  serverTime: string;
  visible: boolean;
  event: {
    id: string;
    name: string;
    status: EventStatus;
    checkpointStatus: 'OPEN' | 'FINALIZED';
    startedAt: string | null;
    remainingMs: number;
    scoringMode: 'OFFICIAL_SRS' | 'POINTS_BASED';
    branding: {
      title: string;
      subtitle: string;
      department: string;
      association: string;
    };
  };
  winner: { teamId: string; teamName: string; wonAt: string; elapsedMs: number } | null;
  teams: Array<{
    rank: number;
    teamId: string;
    teamName: string;
    teamCode: string;
    state: TeamState;
    currentRound: string;
    unlockCompleted: number;
    tasksCompleted: number;
    techCompleted: number;
    funCompleted: number;
    progressPct: number;
    points: number;
    qualificationStatus: 'PENDING' | 'QUALIFIED' | 'ELIMINATED';
    checkpointElapsedMs: number | null;
    checkpointRank: number | null;
    finishedAt: string | null;
    isWinner: boolean;
  }>;
  recentActivity: Array<{
    id: string;
    eventType: string;
    summary: string;
    createdAt: string;
    teamName: string | null;
  }>;
}
