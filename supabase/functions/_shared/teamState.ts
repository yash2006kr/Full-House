import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.49.4';
import {
  computeDisplayMeta,
  computeEffectiveElapsedMs,
  computeRemainingMs,
  computeTeamPoints,
  ensureDefaultEvent,
  getEventSettings,
} from './platform.ts';

export async function buildTeamFullState(sb: SupabaseClient, teamId: string) {
  const ev = await ensureDefaultEvent(sb);
  const settings = await getEventSettings(sb, ev.id);
  const meta = computeDisplayMeta(ev, settings);

  const [
    { data: team },
    { data: allTeams },
    { data: questions },
    { data: unlockAttempts },
    { data: tasks },
    { data: stations },
    { data: taskAttempts },
    { data: taskCompletions },
    { data: fragments },
    { data: fragmentUnlocks },
    { data: placements },
    { data: feedback },
    { data: presenceRow },
  ] = await Promise.all([
    sb.from('teams').select('*').eq('id', teamId).single(),
    sb.from('teams').select('id, name, checkpoint_reached_at, checkpoint_rank, checkpoint2_reached_at, checkpoint2_rank, time_extension_ms').eq('event_id', ev.id),
    sb.from('unlock_questions').select('*').eq('event_id', ev.id).order('question_order', { ascending: true }),
    sb.from('unlock_attempts').select('*').eq('team_id', teamId).order('created_at', { ascending: true }),
    sb.from('tasks').select('*').eq('event_id', ev.id).order('cell_index', { ascending: true }),
    sb.from('stations').select('*').eq('event_id', ev.id),
    sb.from('task_attempts').select('*').eq('team_id', teamId).order('created_at', { ascending: true }),
    sb.from('task_completions').select('*').eq('team_id', teamId).eq('revoked', false),
    sb.from('fragments').select('*').eq('event_id', ev.id).order('correct_slot', { ascending: true }),
    sb.from('fragment_unlocks').select('*').eq('team_id', teamId).order('unlocked_at', { ascending: true }),
    sb.from('puzzle_placements').select('*').eq('team_id', teamId).order('slot_index', { ascending: true }),
    sb.from('feedback_responses').select('id').eq('team_id', teamId).maybeSingle(),
    sb.from('team_presence').select('*').eq('team_id', teamId).maybeSingle(),
  ]);

  const setNum = Number(team.unlock_set_number || 1);
  const setQuestions = (questions || []).filter((q: any) => Number(q.set_number) === setNum);
  const unlockAttemptsByQ = new Map<string, any[]>();
  for (const a of unlockAttempts || []) {
    const arr = unlockAttemptsByQ.get(a.question_id) || [];
    arr.push(a);
    unlockAttemptsByQ.set(a.question_id, arr);
  }

  let firstUnsolvedOrder = 6;
  const dossiers = setQuestions.map((q: any) => {
    const atts = unlockAttemptsByQ.get(q.id) || [];
    const solvedAtt = atts.find((a) => a.is_correct);
    const solved = Boolean(solvedAtt);
    if (!solved && q.question_order < firstUnsolvedOrder) {
      firstUnsolvedOrder = q.question_order;
    }
    return { q, atts, solvedAtt, solved };
  });

  const round1Dossiers = dossiers.map(({ q, atts, solvedAtt, solved }) => {
    const unlocked = q.question_order <= firstUnsolvedOrder;
    const isCurrent = !solved && q.question_order === firstUnsolvedOrder;
    return {
      id: q.id,
      order: q.question_order,
      unlocked,
      isCurrent,
      title: q.title,
      dossierTag: q.dossier_tag,
      prompt: unlocked ? q.prompt : 'Locked until previous riddle is solved.',
      hint: unlocked ? q.hint : null,
      solved,
      solvedAt: solvedAtt ? solvedAtt.created_at : null,
      revealedChar: solved ? q.code_character : null,
      attemptsUsed: atts.filter((a) => !a.is_correct).length,
      maxRetries: q.max_retries,
      attempts: atts.slice(-5).map((a) => ({
        id: a.id,
        submittedAnswer: a.submitted_answer,
        isCorrect: Boolean(a.is_correct),
        createdAt: a.created_at,
      })),
    };
  });

  const round1AllSolved = round1Dossiers.length > 0 && round1Dossiers.every((d: any) => d.solved);
  const round2Unlocked = ['BINGO_SEQUENTIAL', 'CHECKPOINT_WAIT', 'BINGO_OPEN', 'CHECKPOINT_2_WAIT', 'REVEAL_ACTIVE', 'FINISHED'].includes(team.state);

  const stationMap = new Map((stations || []).map((s: any) => [s.id, s]));
  const compMap = new Map((taskCompletions || []).map((c: any) => [c.task_id, c]));
  const attemptByTask = new Map<string, any[]>();
  for (const a of taskAttempts || []) {
    const arr = attemptByTask.get(a.task_id) || [];
    arr.push(a);
    attemptByTask.set(a.task_id, arr);
  }
  const fragByTaskId = new Map((fragments || []).filter((f: any) => f.assigned_task_id).map((f: any) => [f.assigned_task_id, f]));
  const unlockedFragIds = new Set((fragmentUnlocks || []).map((u: any) => u.fragment_id));

  // Sequential technical gating before checkpoint_wait/bingo_open
  const techTasksSorted = (tasks || [])
    .filter((t: any) => t.sequential_order !== null)
    .sort((a: any, b: any) => Number(a.sequential_order) - Number(b.sequential_order));
  const nextSeqTask = techTasksSorted.find((t: any) => !compMap.has(t.id));

  const gridTasks = (tasks || []).map((t: any) => {
    const comp = compMap.get(t.id);
    const atts = attemptByTask.get(t.id) || [];
    const st = t.station_id ? stationMap.get(t.station_id) : null;
    const frag = fragByTaskId.get(t.id) || null;
    const isCompleted = Boolean(comp);

    let status: 'LOCKED' | 'AVAILABLE' | 'PENDING_VERIFICATION' | 'COMPLETED' = 'LOCKED';
    if (isCompleted) status = 'COMPLETED';
    else if (!round2Unlocked || ev.status === 'DRAFT' || ev.status === 'READY') status = 'LOCKED';
    else if (team.state === 'BINGO_SEQUENTIAL') {
      if (t.sequential_order !== null && nextSeqTask?.id === t.id) status = 'AVAILABLE';
      else status = 'LOCKED';
    } else if (['BINGO_OPEN', 'REVEAL_ACTIVE', 'FINISHED'].includes(team.state)) {
      status = 'AVAILABLE';
    }

    const canSeeDetails = status === 'AVAILABLE' || status === 'COMPLETED';
    let fragmentState: 'NONE' | 'HIDDEN' | 'SEALED' | 'UNLOCKED' = 'NONE';
    if (frag) {
      if (unlockedFragIds.has(frag.id)) fragmentState = 'UNLOCKED';
      else if (frag.is_final_sealed && team.state !== 'REVEAL_ACTIVE' && team.state !== 'FINISHED') fragmentState = 'SEALED';
      else fragmentState = 'HIDDEN';
    }

    return {
      id: t.id,
      code: t.code,
      category: t.category,
      cellIndex: t.cell_index,
      sequentialOrder: t.sequential_order,
      validationType: t.validation_type,
      status,
      qrEligible: status === 'AVAILABLE' && t.validation_type === 'PHYSICAL',
      title: canSeeDetails ? t.title : `Task ${t.code}`,
      prompt: canSeeDetails ? t.prompt : null,
      codeSnippet: canSeeDetails ? t.code_snippet : null,
      imageUrl: canSeeDetails ? t.image_url : null,
      options: canSeeDetails && Array.isArray(t.options_json) ? t.options_json : [],
      station: st ? { id: st.id, code: st.code, name: st.name, location: st.location_label } : null,
      attemptsUsed: atts.filter((a) => !a.is_correct).length,
      maxRetries: t.max_retries,
      completedAt: comp ? comp.completed_at : null,
      completedByType: comp ? comp.completed_by_type : null,
      hasFragment: Boolean(frag),
      fragmentState,
      fragmentOpaqueId: frag && unlockedFragIds.has(frag.id) ? frag.opaque_id : null,
    };
  });

  const fragMap = new Map((fragments || []).map((f: any) => [f.id, f]));
  const taskById = new Map((tasks || []).map((t: any) => [t.id, t]));
  const unlockedFragmentsList = (fragmentUnlocks || [])
    .map((u: any) => {
      const f = fragMap.get(u.fragment_id);
      if (!f) return null;
      const t = f.assigned_task_id ? taskById.get(f.assigned_task_id) : null;
      return {
        opaqueId: f.opaque_id,
        isFinalSealed: Boolean(f.is_final_sealed),
        unlockedAt: u.unlocked_at,
        taskCode: t?.code || null,
      };
    })
    .filter(Boolean);

  const placementItems = (placements || [])
    .map((p: any) => {
      const f = fragMap.get(p.fragment_id);
      if (!f) return null;
      return {
        slotIndex: p.slot_index,
        opaqueId: f.opaque_id,
        rotationDeg: p.rotation_deg,
        mirrorH: Boolean(p.mirror_h),
        mirrorV: Boolean(p.mirror_v),
      };
    })
    .filter(Boolean);

  const { total: points, penaltiesDeducted } = await computeTeamPoints(
    sb,
    ev.id,
    teamId,
    Boolean(settings.gameplay.penalties.allowNegativeScore)
  );

  let completedTechCount = 0;
  let completedFunCount = 0;
  for (const c of taskCompletions || []) {
    const t = taskById.get(c.task_id);
    if (t?.category === 'TECHNICAL') completedTechCount++;
    else completedFunCount++;
  }

  const cp1Ordered = (allTeams || [])
    .filter((x: any) => x.checkpoint_reached_at)
    .sort((a: any, b: any) => new Date(a.checkpoint_reached_at).getTime() - new Date(b.checkpoint_reached_at).getTime());
  const provisionalRank = team.checkpoint_reached_at ? cp1Ordered.findIndex((x: any) => x.id === team.id) + 1 : null;

  const cp2Ordered = (allTeams || [])
    .filter((x: any) => x.checkpoint2_reached_at)
    .sort((a: any, b: any) => new Date(a.checkpoint2_reached_at).getTime() - new Date(b.checkpoint2_reached_at).getTime());
  const provisionalCp2Rank = team.checkpoint2_reached_at ? cp2Ordered.findIndex((x: any) => x.id === team.id) + 1 : null;

  const winnerTeam = ev.winner_team_id ? (allTeams || []).find((x: any) => x.id === ev.winner_team_id) : null;
  const teamExtMs = Number(team.time_extension_ms || 0);

  const onlineRecent =
    presenceRow?.last_heartbeat_at && Date.now() - new Date(presenceRow.last_heartbeat_at).getTime() < 45_000
      ? 'ONLINE'
      : team.logged_in_at
        ? 'RECONNECTING'
        : 'OFFLINE';

  return {
    serverTime: new Date().toISOString(),
    event: {
      id: ev.id,
      name: ev.name,
      isDemo: false,
      status: ev.status,
      displayStatus: meta.displayStatus,
      countdownToStartMs: meta.countdownToStartMs,
      checkpointStatus: ev.checkpoint_status,
      checkpoint2Status: ev.checkpoint2_status,
      startedAt: ev.started_at,
      pausedAt: ev.paused_at,
      totalPausedMs: Number(ev.total_paused_ms || 0),
      remainingMs: computeRemainingMs(ev, settings, teamExtMs),
      elapsedMs: computeEffectiveElapsedMs(ev, teamExtMs),
      checkpointDeadlineAt: ev.checkpoint_deadline_at,
      winner: winnerTeam
        ? {
            teamId: winnerTeam.id,
            teamName: winnerTeam.name,
            wonAt: ev.won_at || new Date().toISOString(),
            confirmedByHost: Boolean(ev.winner_confirmed_by_host),
          }
        : null,
      branding: settings.branding,
      timers: settings.timers,
      gameplay: {
        allowFragmentRotation: Boolean(settings.gameplay.allowFragmentRotation),
        stopSubmissionsAfterWinner: Boolean(settings.gameplay.stopSubmissionsAfterWinner),
        eliminationCount: Number(settings.gameplay.eliminationCount || 10),
        winnerPolicyMode: settings.gameplay.winnerPolicyMode || 'DIGITAL_FIRST_VALID',
        checkpoint2: settings.gameplay.checkpoint2,
        penalties: settings.gameplay.penalties,
      },
      feedbackConfig: settings.feedback,
      scoringMode: settings.scoringMode,
      techWarzEnabled: settings.techWarzEnabled,
    },
    team: {
      id: team.id,
      teamCode: team.team_code,
      name: team.name,
      state: team.state,
      members: Array.isArray(team.members_json) ? team.members_json : [],
      unlockSetNumber: team.unlock_set_number,
      round1Ready: Boolean(team.round1_ready),
      round1ReadyAt: team.round1_ready_at,
      loggedInAt: team.logged_in_at,
      lastActivityAt: team.last_activity_at,
      presence: onlineRecent,
      unlockCompletedAt: team.unlock_completed_at,
      checkpointReachedAt: team.checkpoint_reached_at,
      checkpointRank: team.checkpoint_rank,
      provisionalRank: provisionalRank && provisionalRank > 0 ? provisionalRank : null,
      qualificationStatus: team.qualification_status,
      checkpoint2ReachedAt: team.checkpoint2_reached_at,
      checkpoint2Rank: team.checkpoint2_rank,
      provisionalCp2Rank: provisionalCp2Rank && provisionalCp2Rank > 0 ? provisionalCp2Rank : null,
      checkpoint2Status: team.checkpoint2_status,
      tabWarningCount: team.tab_warning_count || 0,
      maxTabWarnings: 3,
      penaltiesDeducted,
      eliminationReason: team.elimination_reason,
      eliminatedAt: team.eliminated_at,
      finishedAt: team.finished_at,
      points,
      feedbackSubmitted: Boolean(feedback),
      completedTasksCount: (taskCompletions || []).length,
      completedTechCount,
      completedFunCount,
      fragmentsCount: (fragmentUnlocks || []).length,
    },
    round1: {
      dossiers: round1Dossiers,
      currentQuestionOrder: firstUnsolvedOrder > 5 ? 5 : firstUnsolvedOrder,
      allSolved: round1AllSolved,
    },
    round2: {
      unlocked: round2Unlocked,
      tasks: gridTasks,
    },
    round3: {
      unlocked: team.state === 'REVEAL_ACTIVE' || team.state === 'FINISHED',
      fragments: unlockedFragmentsList,
      placements: placementItems,
    },
  };
}
