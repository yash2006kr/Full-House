import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.49.4';
import { broadcastRealtime, buildLeaderboard, jsonResponse, recordActivity, recordAudit } from './platform.ts';

export async function handleRecoveryRoute(
  req: Request,
  sb: SupabaseClient,
  ev: any,
  staff: any,
  subPath: string
): Promise<Response | null> {
  const body = req.method === 'GET' ? {} : await req.json().catch(() => ({}));
  const reason = String(body.reason || 'Administrative recovery action');
  const now = new Date().toISOString();

  // POST /recovery/all-teams/round-restart
  if (req.method === 'POST' && subPath === '/all-teams/round-restart') {
    const roundNumber = Number(body.roundNumber ?? body.round);
    if (![1, 2, 3].includes(roundNumber)) {
      return jsonResponse(req, 400, { error: 'roundNumber must be 1, 2, or 3', code: 'INVALID_ROUND' });
    }
    const { data: teams } = await sb.from('teams').select('id, name, state').eq('event_id', ev.id);
    const ids = (teams || []).map((t: any) => t.id);
    let updatedCount = 0;

    if (ids.length > 0) {
      if (roundNumber === 1) {
        await sb.from('unlock_attempts').delete().in('team_id', ids);
        await sb.from('task_attempts').delete().in('team_id', ids);
        await sb.from('task_completions').delete().in('team_id', ids);
        await sb.from('fragment_unlocks').delete().in('team_id', ids);
        await sb.from('puzzle_placements').delete().in('team_id', ids);
        await sb.from('feedback_responses').delete().in('team_id', ids);
        await sb
          .from('teams')
          .update({
            state: ev.status === 'RUNNING' || ev.status === 'PAUSED' ? 'UNLOCK_ACTIVE' : 'REGISTERED',
            unlock_completed_at: null,
            checkpoint_reached_at: null,
            checkpoint_rank: null,
            qualification_status: 'PENDING',
            checkpoint2_reached_at: null,
            checkpoint2_rank: null,
            checkpoint2_status: 'PENDING',
            finished_at: null,
            updated_at: now,
          })
          .in('id', ids);
        await sb.from('events').update({ winner_team_id: null, won_at: null, winner_confirmed_by_host: false, checkpoint_status: 'OPEN', checkpoint2_status: 'OPEN' }).eq('id', ev.id);
        updatedCount = ids.length;
      } else if (roundNumber === 2) {
        await sb.from('task_attempts').delete().in('team_id', ids);
        await sb.from('task_completions').delete().in('team_id', ids);
        await sb.from('fragment_unlocks').delete().in('team_id', ids);
        await sb.from('puzzle_placements').delete().in('team_id', ids);
        await sb.from('feedback_responses').delete().in('team_id', ids);
        const eligibleIds = (teams || []).filter((t: any) => t.state !== 'REGISTERED' && t.state !== 'UNLOCK_ACTIVE' && t.state !== 'ELIMINATED').map((t: any) => t.id);
        if (eligibleIds.length > 0) {
          await sb
            .from('teams')
            .update({
              state: 'BINGO_SEQUENTIAL',
              checkpoint_reached_at: null,
              checkpoint_rank: null,
              qualification_status: 'PENDING',
              checkpoint2_reached_at: null,
              checkpoint2_rank: null,
              checkpoint2_status: 'PENDING',
              finished_at: null,
              updated_at: now,
            })
            .in('id', eligibleIds);
          updatedCount = eligibleIds.length;
        }
        await sb.from('events').update({ winner_team_id: null, won_at: null, winner_confirmed_by_host: false, checkpoint_status: 'OPEN', checkpoint2_status: 'OPEN' }).eq('id', ev.id);
      } else {
        await sb.from('puzzle_placements').delete().in('team_id', ids);
        await sb.from('feedback_responses').delete().in('team_id', ids);
        const r3Ids = (teams || []).filter((t: any) => t.state === 'REVEAL_ACTIVE' || t.state === 'FINISHED').map((t: any) => t.id);
        if (r3Ids.length > 0) {
          await sb.from('teams').update({ state: 'REVEAL_ACTIVE', finished_at: null, updated_at: now }).in('id', r3Ids);
          updatedCount = r3Ids.length;
        }
        await sb.from('events').update({ winner_team_id: null, won_at: null, winner_confirmed_by_host: false }).eq('id', ev.id);
      }
    }

    await recordAudit(sb, {
      eventId: ev.id,
      actorId: staff.id,
      actorRole: staff.role,
      actorName: staff.display_name,
      action: `RECOVERY_ALL_TEAMS_ROUND_${roundNumber}_RESTART`,
      reason,
      afterState: { roundNumber, updatedCount },
    });
    await recordActivity(sb, ev.id, null, 'ROUND_RESTART', `Admin restarted Round ${roundNumber} for ${updatedCount} team(s).`);
    await broadcastRealtime(sb, 'event:status', { status: ev.status });
    await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
    return jsonResponse(req, 200, { ok: true, roundNumber, updatedCount });
  }

  // Team-specific recovery routes: /:teamId/<action>
  const m = subPath.match(/^\/([^/]+)\/([a-z-]+)$/);
  if (!m) return null;
  const teamId = decodeURIComponent(m[1]);
  const action = m[2];
  const { data: team } = await sb.from('teams').select('*').eq('id', teamId).eq('event_id', ev.id).maybeSingle();
  if (!team) return jsonResponse(req, 404, { error: 'Team not found', code: 'NOT_FOUND' });

  if (action === 'force-sync') {
    await broadcastRealtime(sb, 'team:state', { teamId: team.id });
    return jsonResponse(req, 200, { ok: true });
  }

  if (action === 'session-revoke') {
    await sb.from('team_sessions').update({ revoked: true }).eq('team_id', team.id);
    await sb.from('team_presence').update({ is_online: false, updated_at: now }).eq('team_id', team.id);
    await recordAudit(sb, { eventId: ev.id, actorId: staff.id, actorRole: staff.role, actorName: staff.display_name, action: 'RECOVERY_SESSION_REVOKE', targetTeamId: team.id, reason });
    await broadcastRealtime(sb, 'session:revoked', { teamId: team.id });
    return jsonResponse(req, 200, { ok: true });
  }

  if (action === 'reset-warnings' || action === 'reinstate-tab-elimination' || action === 'reinstate') {
    await sb.from('team_tab_warnings').delete().eq('team_id', team.id);
    await sb.from('point_ledger').delete().eq('team_id', team.id).eq('reason_type', 'TAB_SWITCH_PENALTY');
    const restoredState =
      team.state === 'ELIMINATED'
        ? (team.unlock_completed_at ? 'BINGO_OPEN' : ev.status === 'RUNNING' ? 'UNLOCK_ACTIVE' : 'REGISTERED')
        : team.state;
    await sb
      .from('teams')
      .update({
        tab_warning_count: 0,
        state: restoredState,
        qualification_status: team.qualification_status === 'ELIMINATED' ? 'PENDING' : team.qualification_status,
        elimination_reason: null,
        eliminated_at: null,
        updated_at: now,
      })
      .eq('id', team.id);
    await recordAudit(sb, { eventId: ev.id, actorId: staff.id, actorRole: staff.role, actorName: staff.display_name, action: `RECOVERY_${action.toUpperCase()}`, targetTeamId: team.id, reason });
    await recordActivity(sb, ev.id, team.id, 'TEAM_REINSTATED', `${team.name} warnings/elimination reset cleanly.`);
    await broadcastRealtime(sb, 'team:state', { teamId: team.id });
    await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
    return jsonResponse(req, 200, { ok: true, state: restoredState });
  }

  if (action === 'task-complete' || action === 'tasks-complete-up-to') {
    const taskId = String(body.taskId || '');
    const { data: allTasks } = await sb.from('tasks').select('*').eq('event_id', ev.id).order('cell_index', { ascending: true });
    const targetTask = (allTasks || []).find((t: any) => t.id === taskId);
    if (!targetTask) return jsonResponse(req, 404, { error: 'Task not found', code: 'NOT_FOUND' });

    const toComplete =
      action === 'task-complete'
        ? [targetTask]
        : (allTasks || []).filter((t: any) => Number(t.cell_index) <= Number(targetTask.cell_index));

    for (const t of toComplete) {
      await sb.from('task_completions').upsert({
        team_id: team.id,
        task_id: t.id,
        completed_by_type: 'ADMIN_OVERRIDE',
        verifier_id: staff.id,
        notes: reason,
        revoked: false,
        completed_at: now,
      }, { onConflict: 'team_id,task_id' });
      const { data: frag } = await sb.from('fragments').select('id').eq('event_id', ev.id).eq('assigned_task_id', t.id).maybeSingle();
      if (frag) await sb.from('fragment_unlocks').upsert({ team_id: team.id, fragment_id: frag.id }, { onConflict: 'team_id,fragment_id' });
    }
    if (!team.unlock_completed_at && (team.state === 'REGISTERED' || team.state === 'UNLOCK_ACTIVE')) {
      await sb.from('teams').update({ unlock_completed_at: now, state: 'BINGO_OPEN', updated_at: now }).eq('id', team.id);
    }
    await recordAudit(sb, { eventId: ev.id, actorId: staff.id, actorRole: staff.role, actorName: staff.display_name, action: `RECOVERY_${action.toUpperCase()}`, targetTeamId: team.id, reason, afterState: { count: toComplete.length } });
    await broadcastRealtime(sb, 'team:state', { teamId: team.id });
    await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
    return jsonResponse(req, 200, { ok: true, completedCount: toComplete.length });
  }

  if (action === 'task-revoke') {
    const taskId = String(body.taskId || '');
    await sb.from('task_completions').update({ revoked: true }).eq('team_id', team.id).eq('task_id', taskId);
    await recordAudit(sb, { eventId: ev.id, actorId: staff.id, actorRole: staff.role, actorName: staff.display_name, action: 'RECOVERY_TASK_REVOKE', targetTeamId: team.id, reason });
    await broadcastRealtime(sb, 'team:state', { teamId: team.id });
    await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
    return jsonResponse(req, 200, { ok: true });
  }

  if (action === 'task-reset-attempts') {
    const taskId = String(body.taskId || '');
    await sb.from('task_attempts').delete().eq('team_id', team.id).eq('task_id', taskId).eq('is_correct', false);
    await broadcastRealtime(sb, 'team:state', { teamId: team.id });
    return jsonResponse(req, 200, { ok: true });
  }

  if (action === 'round-transition') {
    const nextState = String(body.targetState || 'BINGO_OPEN');
    await sb.from('teams').update({ state: nextState, updated_at: now }).eq('id', team.id);
    if (nextState === 'REVEAL_ACTIVE') {
      const { data: frags } = await sb.from('fragments').select('id').eq('event_id', ev.id);
      for (const f of frags || []) await sb.from('fragment_unlocks').upsert({ team_id: team.id, fragment_id: f.id }, { onConflict: 'team_id,fragment_id' });
    }
    await recordAudit(sb, { eventId: ev.id, actorId: staff.id, actorRole: staff.role, actorName: staff.display_name, action: 'RECOVERY_ROUND_TRANSITION', targetTeamId: team.id, reason, afterState: { state: nextState } });
    await broadcastRealtime(sb, 'team:state', { teamId: team.id });
    await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
    return jsonResponse(req, 200, { ok: true });
  }

  if (action === 'time-extend') {
    const minutes = Number(body.minutes || 5);
    const nextExt = Number(team.time_extension_ms || 0) + minutes * 60_000;
    await sb.from('teams').update({ time_extension_ms: nextExt, updated_at: now }).eq('id', team.id);
    await recordAudit(sb, { eventId: ev.id, actorId: staff.id, actorRole: staff.role, actorName: staff.display_name, action: 'RECOVERY_TIME_EXTEND', targetTeamId: team.id, reason, afterState: { timeExtensionMs: nextExt } });
    await broadcastRealtime(sb, 'team:state', { teamId: team.id });
    return jsonResponse(req, 200, { ok: true });
  }

  if (action === 'puzzle-clear') {
    await sb.from('puzzle_placements').delete().eq('team_id', team.id);
    await broadcastRealtime(sb, 'team:state', { teamId: team.id });
    return jsonResponse(req, 200, { ok: true });
  }

  if (action === 'fragments-repair') {
    const [{ data: comps }, { data: frags }] = await Promise.all([
      sb.from('task_completions').select('task_id').eq('team_id', team.id).eq('revoked', false),
      sb.from('fragments').select('id, assigned_task_id, is_final_sealed').eq('event_id', ev.id),
    ]);
    const compIds = new Set((comps || []).map((c: any) => c.task_id));
    for (const f of frags || []) {
      if ((f.assigned_task_id && compIds.has(f.assigned_task_id)) || team.state === 'REVEAL_ACTIVE' || team.state === 'FINISHED') {
        await sb.from('fragment_unlocks').upsert({ team_id: team.id, fragment_id: f.id }, { onConflict: 'team_id,fragment_id' });
      }
    }
    await broadcastRealtime(sb, 'team:state', { teamId: team.id });
    return jsonResponse(req, 200, { ok: true });
  }

  if (action === 'full-reset') {
    await sb.from('unlock_attempts').delete().eq('team_id', team.id);
    await sb.from('task_attempts').delete().eq('team_id', team.id);
    await sb.from('task_completions').delete().eq('team_id', team.id);
    await sb.from('fragment_unlocks').delete().eq('team_id', team.id);
    await sb.from('puzzle_placements').delete().eq('team_id', team.id);
    await sb.from('point_ledger').delete().eq('team_id', team.id);
    await sb.from('team_tab_warnings').delete().eq('team_id', team.id);
    await sb.from('feedback_responses').delete().eq('team_id', team.id);
    await sb.from('teams').update({
      state: ev.status === 'RUNNING' ? 'UNLOCK_ACTIVE' : 'REGISTERED',
      tab_warning_count: 0,
      qualification_status: 'PENDING',
      checkpoint2_status: 'PENDING',
      checkpoint_reached_at: null,
      checkpoint_rank: null,
      checkpoint2_reached_at: null,
      checkpoint2_rank: null,
      elimination_reason: null,
      eliminated_at: null,
      finished_at: null,
      updated_at: now,
    }).eq('id', team.id);
    await recordAudit(sb, { eventId: ev.id, actorId: staff.id, actorRole: staff.role, actorName: staff.display_name, action: 'RECOVERY_FULL_RESET', targetTeamId: team.id, reason });
    await broadcastRealtime(sb, 'team:state', { teamId: team.id });
    await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
    return jsonResponse(req, 200, { ok: true });
  }

  if (action === 'snapshot-create') {
    const { data: snap } = await sb.from('recovery_snapshots').insert({
      event_id: ev.id,
      team_id: team.id,
      label: String(body.label || `Manual snapshot (${new Date().toLocaleTimeString()})`),
      snapshot_json: team,
      created_by: staff.id,
    }).select('*').single();
    return jsonResponse(req, 200, { ok: true, snapshot: snap });
  }

  if (action === 'task-unlock' || action === 'task-relock') {
    if (action === 'task-unlock' && ['REGISTERED', 'UNLOCK_ACTIVE'].includes(team.state)) {
      await sb.from('teams').update({ state: 'BINGO_OPEN', unlock_completed_at: team.unlock_completed_at || now, updated_at: now }).eq('id', team.id);
    }
    await recordAudit(sb, { eventId: ev.id, actorId: staff.id, actorRole: staff.role, actorName: staff.display_name, action: `RECOVERY_${action.toUpperCase()}`, targetTeamId: team.id, reason });
    await broadcastRealtime(sb, 'team:state', { teamId: team.id });
    return jsonResponse(req, 200, { ok: true });
  }

  if (action === 'round-restart') {
    const r = Number(body.roundNumber ?? body.round ?? 1);
    if (r === 1) {
      await sb.from('unlock_attempts').delete().eq('team_id', team.id);
      await sb.from('task_attempts').delete().eq('team_id', team.id);
      await sb.from('task_completions').delete().eq('team_id', team.id);
      await sb.from('fragment_unlocks').delete().eq('team_id', team.id);
      await sb.from('puzzle_placements').delete().eq('team_id', team.id);
      await sb.from('teams').update({ state: ev.status === 'RUNNING' ? 'UNLOCK_ACTIVE' : 'REGISTERED', unlock_completed_at: null, checkpoint_reached_at: null, checkpoint_rank: null, qualification_status: 'PENDING', finished_at: null, updated_at: now }).eq('id', team.id);
    } else if (r === 2) {
      await sb.from('task_attempts').delete().eq('team_id', team.id);
      await sb.from('task_completions').delete().eq('team_id', team.id);
      await sb.from('fragment_unlocks').delete().eq('team_id', team.id);
      await sb.from('puzzle_placements').delete().eq('team_id', team.id);
      await sb.from('teams').update({ state: 'BINGO_SEQUENTIAL', checkpoint_reached_at: null, checkpoint_rank: null, qualification_status: 'PENDING', finished_at: null, updated_at: now }).eq('id', team.id);
    } else {
      await sb.from('puzzle_placements').delete().eq('team_id', team.id);
      await sb.from('teams').update({ state: 'REVEAL_ACTIVE', finished_at: null, updated_at: now }).eq('id', team.id);
    }
    await recordAudit(sb, { eventId: ev.id, actorId: staff.id, actorRole: staff.role, actorName: staff.display_name, action: `RECOVERY_ROUND_${r}_RESTART`, targetTeamId: team.id, reason });
    await broadcastRealtime(sb, 'team:state', { teamId: team.id });
    await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
    return jsonResponse(req, 200, { ok: true });
  }

  return jsonResponse(req, 404, { error: `Unknown recovery action: ${action}`, code: 'NOT_FOUND' });
}
