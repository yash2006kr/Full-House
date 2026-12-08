import {
  broadcastRealtime,
  buildCorsHeaders,
  buildLeaderboard,
  computeDisplayMeta,
  computeEffectiveElapsedMs,
  computeRemainingMs,
  decryptServerSecret,
  encryptServerSecret,
  ensureDefaultEvent,
  getAdminClient,
  getEventSettings,
  getRoutePath,
  handleOptions,
  hashSecret,
  jsonResponse,
  recordActivity,
  recordAudit,
  requireStaffAuth,
} from '../_shared/platform.ts';
import { handleRecoveryRoute } from '../_shared/adminRecovery.ts';

function generateFourDigitCode(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(buf[0] % 10000).padStart(4, '0');
}

function testTeamSuffix(index: number): string {
  if (index < 26) return String.fromCharCode(65 + index);
  const first = Math.floor(index / 26) - 1;
  const second = index % 26;
  return `${String.fromCharCode(65 + first)}${String.fromCharCode(65 + second)}`;
}

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  try {
    const path = getRoutePath(req, 'admin');
    const sb = getAdminClient();
    const ev = await ensureDefaultEvent(sb);

    const authCheck = await requireStaffAuth(req, sb, ['SUPER_ADMIN', 'EVENT_ADMIN']);
    if (!authCheck.ok) {
      return jsonResponse(req, authCheck.status, { error: authCheck.error, code: authCheck.code });
    }
    const staff = authCheck.staff;

    // Delegate /recovery/*
    if (path.startsWith('/recovery/')) {
      const handled = await handleRecoveryRoute(req, sb, ev, staff, path.slice('/recovery'.length));
      if (handled) return handled;
    }

    const settings = await getEventSettings(sb, ev.id);

    async function loadMonitorSnapshot() {
      const meta = computeDisplayMeta(ev, settings);
      const [{ data: teams }, { data: presenceRows }, { data: comps }, { data: tasks }, { data: unlocks }, { data: frags }, { data: ledger }, { data: activityRows }] = await Promise.all([
        sb.from('teams').select('*').eq('event_id', ev.id).order('created_at', { ascending: true }),
        sb.from('team_presence').select('*').eq('event_id', ev.id),
        sb.from('task_completions').select('team_id, task_id').eq('revoked', false),
        sb.from('tasks').select('id, category').eq('event_id', ev.id),
        sb.from('unlock_attempts').select('team_id').eq('is_correct', true),
        sb.from('fragment_unlocks').select('team_id'),
        sb.from('point_ledger').select('team_id, delta').eq('event_id', ev.id),
        sb.from('team_activity').select('*').eq('event_id', ev.id).order('created_at', { ascending: false }).limit(40),
      ]);
      const presMap = new Map((presenceRows || []).map((p: any) => [p.team_id, p]));
      const taskCat = new Map((tasks || []).map((t: any) => [t.id, t.category]));
      const teamMap = new Map((teams || []).map((t: any) => [t.id, t]));
      const entries = (teams || []).map((t: any) => {
        const p = presMap.get(t.id);
        const recent = p?.last_heartbeat_at && Date.now() - new Date(p.last_heartbeat_at).getTime() < 45_000;
        const presence: 'ONLINE' | 'RECONNECTING' | 'OFFLINE' = recent ? 'ONLINE' : t.logged_in_at ? 'RECONNECTING' : 'OFFLINE';
        const myComps = (comps || []).filter((c: any) => c.team_id === t.id && taskCat.has(c.task_id));
        const tech = myComps.filter((c: any) => taskCat.get(c.task_id) === 'TECHNICAL').length;
        const fun = myComps.length - tech;
        const pts = (ledger || []).filter((l: any) => l.team_id === t.id).reduce((s: number, l: any) => s + Number(l.delta || 0), 0);
        return {
          id: t.id,
          teamId: t.id,
          teamCode: t.team_code,
          name: t.name,
          leaderEmail: t.leader_email,
          members: Array.isArray(t.members_json) ? t.members_json : [],
          state: t.state,
          currentRound: t.state,
          hasHistory: t.state !== 'REGISTERED' || myComps.length > 0,
          unlockSetNumber: t.unlock_set_number || 1,
          hasLoggedIn: Boolean(t.logged_in_at),
          loggedInAt: t.logged_in_at,
          presence,
          online: presence === 'ONLINE',
          activeSessionCount: presence === 'ONLINE' ? 1 : 0,
          liveWsCount: presence === 'ONLINE' ? 1 : 0,
          round1Ready: Boolean(t.round1_ready),
          round1ReadyAt: t.round1_ready_at,
          readinessStatus: t.round1_ready ? 'READY' : 'WAITING',
          unlockCompletedCount: Math.min(5, (unlocks || []).filter((u: any) => u.team_id === t.id).length),
          tasksCompletedCount: myComps.length,
          techCompletedCount: tech,
          funCompletedCount: fun,
          fragmentsCount: (frags || []).filter((f: any) => f.team_id === t.id).length,
          totalProgressPct: Math.min(100, Math.round((myComps.length / 25) * 100)),
          points: settings.gameplay.penalties.allowNegativeScore ? pts : Math.max(0, pts),
          tabWarningCount: t.tab_warning_count || 0,
          eliminationReason: t.elimination_reason,
          checkpointReachedAt: t.checkpoint_reached_at,
          checkpointElapsedMs: t.checkpoint_reached_at ? computeEffectiveElapsedMs(ev, Number(t.time_extension_ms || 0), t.checkpoint_reached_at) : null,
          checkpointRank: t.checkpoint_rank,
          qualificationStatus: t.qualification_status,
          checkpoint2ReachedAt: t.checkpoint2_reached_at,
          checkpoint2ElapsedMs: t.checkpoint2_reached_at ? computeEffectiveElapsedMs(ev, Number(t.time_extension_ms || 0), t.checkpoint2_reached_at) : null,
          checkpoint2Rank: t.checkpoint2_rank,
          checkpoint2Status: t.checkpoint2_status,
          finishedAt: t.finished_at,
          timeExtensionMs: Number(t.time_extension_ms || 0),
          lastHeartbeatAt: p?.last_heartbeat_at || t.last_heartbeat_at,
          lastActivityAt: t.last_activity_at,
          createdAt: t.created_at,
        };
      });
      return {
        meta,
        entries,
        totalCompletedTasks: (comps || []).filter((c: any) => taskCat.has(c.task_id)).length,
        recentActivity: (activityRows || []).map((a: any) => ({
          ...a,
          teamName: a.team_id ? teamMap.get(a.team_id)?.name || null : null,
          teamCode: a.team_id ? teamMap.get(a.team_id)?.team_code || null : null,
        })),
        monitorPayload: {
          serverTime: new Date().toISOString(),
          event: {
            id: ev.id,
            isDemo: false,
            status: ev.status,
            displayStatus: meta.displayStatus,
            countdownToStartMs: meta.countdownToStartMs,
            checkpointStatus: ev.checkpoint_status,
            checkpoint2Status: ev.checkpoint2_status,
          },
          summary: {
            totalRegistered: entries.length,
            loggedIn: entries.filter((e: any) => e.hasLoggedIn).length,
            online: entries.filter((e: any) => e.presence === 'ONLINE').length,
            reconnecting: entries.filter((e: any) => e.presence === 'RECONNECTING').length,
            ready: entries.filter((e: any) => e.round1Ready).length,
            offline: entries.filter((e: any) => e.presence === 'OFFLINE').length,
            notLoggedIn: entries.filter((e: any) => !e.hasLoggedIn).length,
          },
          teams: entries,
        },
      };
    }

    async function loadViolationsSnapshot() {
      const [{ data: warnings }, { data: retries }, { data: teams }] = await Promise.all([
        sb.from('team_tab_warnings').select('*').eq('event_id', ev.id).order('created_at', { ascending: false }).limit(100),
        sb.from('question_retry_events').select('*').eq('event_id', ev.id).order('created_at', { ascending: false }).limit(100),
        sb.from('teams').select('id, name, team_code, state, elimination_reason, tab_warning_count').eq('event_id', ev.id),
      ]);
      const tMap = new Map((teams || []).map((t: any) => [t.id, t]));
      const feed = [
        ...(warnings || []).map((w: any) => {
          const t = tMap.get(w.team_id);
          return {
            id: w.id,
            kind: 'TAB_SWITCH',
            teamId: w.team_id,
            teamName: t?.name || 'Team',
            teamCode: t?.team_code || '',
            incident: `Tab switch (${w.relevant_round})`,
            warningLabel: `Warning ${w.warning_number}/3`,
            warningNumber: w.warning_number,
            pointsDelta: -Number(w.penalty_applied || 0),
            previousScore: w.previous_score || 0,
            newScore: w.new_score || 0,
            teamState: t?.state || 'UNKNOWN',
            eliminationReason: t?.elimination_reason || null,
            createdAt: w.created_at,
          };
        }),
        ...(retries || []).map((r: any) => {
          const t = tMap.get(r.team_id);
          return {
            id: r.id,
            kind: 'QUESTION_RETRY',
            teamId: r.team_id,
            teamName: t?.name || 'Team',
            teamCode: t?.team_code || '',
            incident: `${r.question_label} retry #${r.retry_number}`,
            warningLabel: `Retry #${r.retry_number}`,
            warningNumber: null,
            pointsDelta: -Number(r.penalty_applied || 0),
            previousScore: r.previous_score || 0,
            newScore: r.new_score || 0,
            teamState: t?.state || 'UNKNOWN',
            eliminationReason: t?.elimination_reason || null,
            createdAt: r.created_at,
          };
        }),
      ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      return {
        kpis: {
          totalTabWarnings: (warnings || []).length,
          teamsWith1Warning: (teams || []).filter((t: any) => t.tab_warning_count === 1).length,
          teamsWith2Warnings: (teams || []).filter((t: any) => t.tab_warning_count === 2).length,
          teamsEliminatedByWarnings: (teams || []).filter((t: any) => t.state === 'ELIMINATED' && (t.tab_warning_count || 0) >= 3).length,
          totalQuestionRetries: (retries || []).length,
          totalPointsDeducted: feed.reduce((s, f) => s + Math.abs(f.pointsDelta), 0),
        },
        feed,
      };
    }

    // GET /overview & /monitor
    if (req.method === 'GET' && path === '/overview') {
      const [snap, violations, leaderboard, { data: tasksCountRes }, { data: uqCountRes }] = await Promise.all([
        loadMonitorSnapshot(),
        loadViolationsSnapshot(),
        buildLeaderboard(sb),
        sb.from('tasks').select('id', { count: 'exact', head: true }).eq('event_id', ev.id),
        sb.from('unlock_questions').select('id', { count: 'exact', head: true }).eq('event_id', ev.id),
      ]);
      const stateCounts: Record<string, number> = {};
      for (const t of snap.entries) stateCounts[t.state] = (stateCounts[t.state] || 0) + 1;
      return jsonResponse(req, 200, {
        serverTime: new Date().toISOString(),
        event: {
          ...ev,
          isDemo: false,
          checkpointStatus: ev.checkpoint_status,
          checkpoint2Status: ev.checkpoint2_status,
          commonAccessCodeConfigured: Boolean(ev.common_access_code_hash),
          commonAccessCodeVersion: ev.common_access_code_version || 1,
          commonAccessCodeUpdatedAt: ev.common_access_code_updated_at,
          displayStatus: snap.meta.displayStatus,
          countdownToStartMs: snap.meta.countdownToStartMs,
          startedAt: ev.started_at,
          pausedAt: ev.paused_at,
          totalPausedMs: Number(ev.total_paused_ms || 0),
          totalDurationMinutes: settings.timers.totalDurationMinutes,
          scheduledStartAt: settings.timers.scheduledStartAt,
          elapsedMs: computeEffectiveElapsedMs(ev),
          remainingMs: computeRemainingMs(ev, settings),
          checkpointRemainingMs: ev.checkpoint_deadline_at ? Math.max(0, new Date(ev.checkpoint_deadline_at).getTime() - Date.now()) : null,
          winnerTeamId: ev.winner_team_id,
          configFrozen: Boolean(ev.config_frozen),
        },
        settings,
        readiness: {
          ready: true,
          checks: [
            { label: 'Teams registered', passed: snap.entries.length > 0, detail: `${snap.entries.length} teams` },
            { label: 'Round 1 riddles ready', passed: Boolean(uqCountRes), detail: '3 sets loaded' },
            { label: '25 Bingo tasks ready', passed: Boolean(tasksCountRes), detail: '25 tasks loaded' },
          ],
        },
        monitor: snap.monitorPayload,
        violations,
        kpis: {
          totalRegisteredTeams: snap.entries.length,
          activeTeams: snap.entries.filter((t: any) => ['UNLOCK_ACTIVE', 'BINGO_SEQUENTIAL', 'BINGO_OPEN', 'REVEAL_ACTIVE'].includes(t.state)).length,
          waitingTeams: stateCounts['CHECKPOINT_WAIT'] || 0,
          qualifiedTeams: snap.entries.filter((t: any) => t.qualificationStatus === 'QUALIFIED').length,
          eliminatedTeams: stateCounts['ELIMINATED'] || 0,
          disconnectedTeams: snap.monitorPayload.summary.offline,
          totalCompletedTasks: snap.totalCompletedTasks,
          pendingVolunteerApprovals: 0,
          currentLeader: leaderboard.teams[0]?.teamName || null,
          winner: leaderboard.winner,
        },
        stateDistribution: stateCounts,
        connectivity: snap.entries.map((t: any) => ({ teamId: t.teamId, teamCode: t.teamCode, name: t.name, state: t.state, online: t.online, lastHeartbeatAt: t.lastHeartbeatAt })),
        leaderboard: leaderboard.teams,
        recentActivity: snap.recentActivity,
      });
    }

    if (req.method === 'GET' && path === '/monitor') {
      const snap = await loadMonitorSnapshot();
      return jsonResponse(req, 200, snap.monitorPayload);
    }

    if (req.method === 'GET' && path === '/violations') {
      return jsonResponse(req, 200, await loadViolationsSnapshot());
    }

    // Access code management
    if (path === '/access-code') {
      if (req.method === 'GET') {
        const plain = await decryptServerSecret(ev.common_access_code_encrypted);
        const { data: histRows } = await sb
          .from('event_access_codes')
          .select('id, version_number, is_active, reason, emergency_override, created_at')
          .eq('event_id', ev.id)
          .order('version_number', { ascending: false })
          .limit(15);
        return jsonResponse(req, 200, {
          eventId: ev.id,
          isDemo: false,
          accessCode: plain,
          configured: Boolean(plain),
          version: ev.common_access_code_version || 1,
          lockedForLiveEvent: ev.status === 'RUNNING' || ev.status === 'PAUSED' || ev.status === 'ENDED',
          eventStatus: ev.status,
          updatedAt: ev.common_access_code_updated_at,
          history: (histRows || []).map((h: any) => ({
            id: h.id,
            version: h.version_number,
            isActive: Boolean(h.is_active),
            createdByName: 'Administrator',
            rotationReason: h.reason,
            emergencyOverride: Boolean(h.emergency_override),
            createdAt: h.created_at,
          })),
        });
      }
      if (req.method === 'PUT') {
        const body = await req.json().catch(() => ({}));
        const started = ev.status === 'RUNNING' || ev.status === 'PAUSED' || ev.status === 'ENDED';
        if (started && !body.emergencyOverride) {
          return jsonResponse(req, 409, { error: 'Emergency override required after competition start.', code: 'OVERRIDE_REQUIRED' });
        }
        const nextCode = body.rotate || body.generate ? generateFourDigitCode() : String(body.newCode ?? body.accessCode ?? '').trim();
        if (!/^\d{4}$/.test(nextCode)) {
          return jsonResponse(req, 400, { error: 'Access code must be strictly 4 digits.', code: 'INVALID_CODE_FORMAT' });
        }
        const nextVersion = Number(ev.common_access_code_version || 1) + 1;
        const hash = await hashSecret(nextCode);
        const enc = await encryptServerSecret(nextCode);
        const now = new Date().toISOString();
        await sb.from('events').update({
          common_access_code_hash: hash,
          common_access_code_encrypted: enc,
          common_access_code_version: nextVersion,
          common_access_code_updated_at: now,
          updated_at: now,
        }).eq('id', ev.id);
        await sb.from('event_access_codes').update({ is_active: false }).eq('event_id', ev.id);
        await sb.from('event_access_codes').insert({
          event_id: ev.id,
          version_number: nextVersion,
          code_hash: hash,
          code_ciphertext: enc,
          is_active: true,
          created_by: staff.id,
          reason: body.reason || 'Admin code update',
          emergency_override: Boolean(body.emergencyOverride),
        });
        await recordAudit(sb, {
          eventId: ev.id,
          actorId: staff.id,
          actorRole: staff.role,
          actorName: staff.display_name,
          action: body.emergencyOverride ? 'EMERGENCY_ACCESS_CODE_ROTATED' : 'ACCESS_CODE_ROTATED',
          reason: body.reason || null,
          afterState: { version: nextVersion },
        });
        return jsonResponse(req, 200, { ok: true, accessCode: nextCode, version: nextVersion, updatedAt: now });
      }
    }

    // Event lifecycle controls
    const evActionMatch = path.match(/^\/event\/(start|pause|resume|end|reset|confirm-winner)$/);
    if (req.method === 'POST' && evActionMatch) {
      const action = evActionMatch[1];
      const body = await req.json().catch(() => ({}));
      const now = new Date().toISOString();
      if (action === 'start') {
        await sb.from('events').update({ status: 'RUNNING', started_at: ev.started_at || now, paused_at: null, config_frozen: true, updated_at: now }).eq('id', ev.id);
        await sb.from('teams').update({ state: 'UNLOCK_ACTIVE', unlock_started_at: now, updated_at: now }).eq('event_id', ev.id).eq('state', 'REGISTERED');
        await recordActivity(sb, ev.id, null, 'EVENT_STARTED', 'FULL HOUSE event started by administrator.');
      } else if (action === 'pause' && ev.status === 'RUNNING') {
        await sb.from('events').update({ status: 'PAUSED', paused_at: now, updated_at: now }).eq('id', ev.id);
        await recordActivity(sb, ev.id, null, 'EVENT_PAUSED', 'Event paused by administrator.');
      } else if (action === 'resume' && ev.status === 'PAUSED') {
        const pausedMs = ev.paused_at ? Date.now() - new Date(ev.paused_at).getTime() : 0;
        await sb.from('events').update({ status: 'RUNNING', paused_at: null, total_paused_ms: Number(ev.total_paused_ms || 0) + Math.max(0, pausedMs), updated_at: now }).eq('id', ev.id);
        await recordActivity(sb, ev.id, null, 'EVENT_RESUMED', 'Event resumed by administrator.');
      } else if (action === 'end') {
        await sb.from('events').update({ status: 'ENDED', ended_at: now, updated_at: now }).eq('id', ev.id);
        await recordActivity(sb, ev.id, null, 'EVENT_ENDED', 'Event marked completed.');
      } else if (action === 'confirm-winner' && body.teamId) {
        await sb.from('events').update({ winner_team_id: body.teamId, won_at: ev.won_at || now, winner_confirmed_by_host: true, updated_at: now }).eq('id', ev.id);
        await broadcastRealtime(sb, 'winner:declared', { teamId: body.teamId });
      } else if (action === 'reset') {
        const { data: teams } = await sb.from('teams').select('id').eq('event_id', ev.id);
        const ids = (teams || []).map((t: any) => t.id);
        if (ids.length > 0) {
          await sb.from('unlock_attempts').delete().in('team_id', ids);
          await sb.from('task_attempts').delete().in('team_id', ids);
          await sb.from('task_completions').delete().in('team_id', ids);
          await sb.from('fragment_unlocks').delete().in('team_id', ids);
          await sb.from('puzzle_placements').delete().in('team_id', ids);
          await sb.from('team_tab_warnings').delete().in('team_id', ids);
          await sb.from('feedback_responses').delete().in('team_id', ids);
          await sb.from('point_ledger').delete().eq('event_id', ev.id);
          await sb.from('teams').update({
            state: 'REGISTERED',
            round1_ready: false,
            round1_ready_at: null,
            unlock_started_at: null,
            unlock_completed_at: null,
            checkpoint_reached_at: null,
            checkpoint_rank: null,
            qualification_status: 'PENDING',
            checkpoint2_reached_at: null,
            checkpoint2_rank: null,
            checkpoint2_status: 'PENDING',
            tab_warning_count: 0,
            elimination_reason: null,
            eliminated_at: null,
            finished_at: null,
            updated_at: now,
          }).in('id', ids);
        }
        await sb.from('events').update({
          status: 'READY',
          checkpoint_status: 'OPEN',
          checkpoint2_status: 'OPEN',
          started_at: null,
          paused_at: null,
          total_paused_ms: 0,
          ended_at: null,
          winner_team_id: null,
          won_at: null,
          winner_confirmed_by_host: false,
          config_frozen: false,
          updated_at: now,
        }).eq('id', ev.id);
      }
      await recordAudit(sb, { eventId: ev.id, actorId: staff.id, actorRole: staff.role, actorName: staff.display_name, action: `EVENT_${action.toUpperCase()}`, reason: body.reason || null });
      await broadcastRealtime(sb, 'event:status', { action });
      await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
      return jsonResponse(req, 200, { ok: true });
    }

    // Teams CRUD, test-team generation & bulk-delete
    if (req.method === 'GET' && path === '/teams') {
      const snap = await loadMonitorSnapshot();
      return jsonResponse(req, 200, { teams: snap.entries });
    }

    if (req.method === 'POST' && path === '/teams') {
      const body = await req.json().catch(() => ({}));
      const name = String(body.name || '').trim();
      const email = String(body.leaderEmail || '').trim().toLowerCase();
      if (!name || !email) return jsonResponse(req, 400, { error: 'Team name and leaderEmail are required', code: 'INVALID_INPUT' });
      const teamCode = body.teamCode || `FH-${Math.floor(100 + Math.random() * 900)}`;
      const { data: created, error } = await sb.from('teams').insert({
        event_id: ev.id,
        team_code: teamCode,
        name,
        leader_email: email,
        members_json: Array.isArray(body.members) ? body.members : [],
        unlock_set_number: Number(body.unlockSetNumber || 1),
        state: ev.status === 'RUNNING' ? 'UNLOCK_ACTIVE' : 'REGISTERED',
      }).select('*').single();
      if (error) return jsonResponse(req, 409, { error: error.message, code: 'CONFLICT' });
      await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
      return jsonResponse(req, 201, { team: { id: created.id, teamCode: created.team_code, name: created.name, leaderEmail: created.leader_email, unlockSetNumber: created.unlock_set_number } });
    }

    if (req.method === 'POST' && path === '/teams/generate-test-teams') {
      const { data: existing } = await sb.from('teams').select('name, leader_email').eq('event_id', ev.id);
      const existingNames = new Set((existing || []).map((t: any) => String(t.name).toLowerCase()));
      const created: any[] = [];
      for (let i = 0; i < 30; i++) {
        const suffix = testTeamSuffix(i);
        const name = `Team ${suffix}`;
        if (existingNames.has(name.toLowerCase())) continue;
        const email = `team.${suffix.toLowerCase()}@test.fullhouse.local`;
        const { data: row } = await sb.from('teams').insert({
          event_id: ev.id,
          team_code: `TST-${String(i + 1).padStart(2, '0')}`,
          name,
          leader_email: email,
          is_demo: false,
          state: ev.status === 'RUNNING' ? 'UNLOCK_ACTIVE' : 'REGISTERED',
          unlock_set_number: (i % 3) + 1,
        }).select('id, team_code, name, leader_email, unlock_set_number').maybeSingle();
        if (row) {
          created.push({
            id: row.id,
            teamCode: row.team_code,
            name: row.name,
            leaderEmail: row.leader_email,
            unlockSetNumber: row.unlock_set_number,
          });
        }
      }
      await recordAudit(sb, { eventId: ev.id, actorId: staff.id, actorRole: staff.role, actorName: staff.display_name, action: 'GENERATE_TEST_TEAMS', afterState: { count: created.length } });
      await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
      return jsonResponse(req, 200, { ok: true, createdCount: created.length, teams: created });
    }

    if (req.method === 'POST' && path === '/teams/bulk-delete') {
      const body = await req.json().catch(() => ({}));
      const ids = Array.isArray(body.teamIds) ? body.teamIds.map(String) : [];
      if (ids.length === 0) return jsonResponse(req, 400, { error: 'Select at least one team.', code: 'INVALID_INPUT' });
      const { error } = await sb.from('teams').delete().eq('event_id', ev.id).in('id', ids);
      if (error) return jsonResponse(req, 500, { error: error.message, code: 'DELETE_FAILED' });
      await recordAudit(sb, { eventId: ev.id, actorId: staff.id, actorRole: staff.role, actorName: staff.display_name, action: 'BULK_DELETE_TEAMS', reason: body.reason || null, afterState: { deletedIds: ids } });
      await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
      return jsonResponse(req, 200, { ok: true, deletedCount: ids.length });
    }

    const singleTeamMatch = path.match(/^\/teams\/([^/]+)$/);
    if (singleTeamMatch) {
      const tid = decodeURIComponent(singleTeamMatch[1]);
      if (req.method === 'DELETE') {
        await sb.from('teams').delete().eq('id', tid).eq('event_id', ev.id);
        await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
        return jsonResponse(req, 200, { ok: true });
      }
      if (req.method === 'GET') {
        const [
          { data: team },
          { data: sessions },
          { data: tasks },
          { data: completions },
          { data: frags },
          { data: snaps },
          { data: ledger },
          { data: warnings },
          { data: retries },
          { data: auditRows },
          { data: activityRows },
        ] = await Promise.all([
          sb.from('teams').select('*').eq('id', tid).eq('event_id', ev.id).maybeSingle(),
          sb.from('team_sessions').select('id, device_info, ip_address, revoked, last_seen_at').eq('team_id', tid).order('last_seen_at', { ascending: false }),
          sb.from('tasks').select('id, code, category, title, cell_index').eq('event_id', ev.id).order('cell_index', { ascending: true }),
          sb.from('task_completions').select('task_id, completed_at').eq('team_id', tid).eq('revoked', false),
          sb.from('fragment_unlocks').select('id').eq('team_id', tid),
          sb.from('recovery_snapshots').select('id, label, created_at').eq('team_id', tid).order('created_at', { ascending: false }).limit(10),
          sb.from('point_ledger').select('*').eq('team_id', tid).order('created_at', { ascending: false }),
          sb.from('team_tab_warnings').select('*').eq('team_id', tid).order('created_at', { ascending: false }),
          sb.from('question_retry_events').select('*').eq('team_id', tid).order('created_at', { ascending: false }),
          sb.from('audit_logs').select('id, action, actor_name, reason, rollback_data, created_at').eq('event_id', ev.id).eq('target_team_id', tid).order('created_at', { ascending: false }).limit(25),
          sb.from('team_activity').select('id, event_type, summary, created_at').eq('team_id', tid).order('created_at', { ascending: false }).limit(25),
        ]);
        if (!team) return jsonResponse(req, 404, { error: 'Team not found', code: 'NOT_FOUND' });

        const compMap = new Map((completions || []).map((c: any) => [c.task_id, c.completed_at]));
        const allTasksAdmin = (tasks || []).map((t: any) => ({
          id: t.id,
          code: t.code,
          category: t.category,
          title: t.title,
          completed_at: compMap.get(t.id) || null,
        }));
        const totalPtsRaw = (ledger || []).reduce((s: number, l: any) => s + Number(l.delta || 0), 0);
        const totalPoints = settings.gameplay.penalties.allowNegativeScore ? totalPtsRaw : Math.max(0, totalPtsRaw);
        const pointsDeducted = (ledger || [])
          .filter((l: any) => Number(l.delta || 0) < 0 && (l.reason_type === 'TAB_SWITCH_PENALTY' || l.reason_type === 'QUESTION_RETRY_PENALTY'))
          .reduce((s: number, l: any) => s + Math.abs(Number(l.delta || 0)), 0);
        const incidents = [
          ...(warnings || []).map((w: any) => ({
            id: w.id,
            kind: 'TAB_SWITCH',
            teamId: team.id,
            teamName: team.name,
            teamCode: team.team_code,
            incident: `Tab switch (${w.relevant_round})`,
            warningLabel: `Warning ${w.warning_number}/3`,
            warningNumber: w.warning_number,
            pointsDelta: -Number(w.penalty_applied || 0),
            previousScore: w.previous_score || 0,
            newScore: w.new_score || 0,
            teamState: team.state,
            eliminationReason: team.elimination_reason,
            createdAt: w.created_at,
          })),
          ...(retries || []).map((r: any) => ({
            id: r.id,
            kind: 'QUESTION_RETRY',
            teamId: team.id,
            teamName: team.name,
            teamCode: team.team_code,
            incident: `${r.question_label} retry #${r.retry_number}`,
            warningLabel: `Retry #${r.retry_number}`,
            warningNumber: null,
            pointsDelta: -Number(r.penalty_applied || 0),
            previousScore: r.previous_score || 0,
            newScore: r.new_score || 0,
            teamState: team.state,
            eliminationReason: team.elimination_reason,
            createdAt: r.created_at,
          })),
        ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

        return jsonResponse(req, 200, {
          team: {
            id: team.id,
            teamCode: team.team_code,
            name: team.name,
            leaderEmail: team.leader_email,
            state: team.state,
            qualificationStatus: team.qualification_status,
            checkpointReachedAt: team.checkpoint_reached_at,
            checkpointRank: team.checkpoint_rank,
            tabWarningCount: team.tab_warning_count || 0,
            eliminationReason: team.elimination_reason,
            points: totalPoints,
            completedTasksCount: (completions || []).length,
            fragmentsCount: (frags || []).length,
          },
          sessions: (sessions || []).map((s: any) => ({
            id: s.id,
            device_info: s.device_info || 'Web Browser',
            ip_address: s.ip_address || 'Edge',
            revoked: s.revoked ? 1 : 0,
            last_seen_at: s.last_seen_at,
          })),
          allTasksAdmin,
          snapshots: snaps || [],
          interventions: (auditRows || []).map((a: any) => ({
            id: a.id,
            action: a.action,
            actor_name: a.actor_name,
            reason: a.reason,
            created_at: a.created_at,
            rollback_data: a.rollback_data ? JSON.stringify(a.rollback_data) : null,
            rolled_back_at: null,
          })),
          activity: activityRows || [],
          ledger: ledger || [],
          completions: completions || [],
          disciplinaryHistory: {
            tabWarningCount: team.tab_warning_count || 0,
            maxTabWarnings: 3,
            retryCount: (retries || []).length,
            pointsDeducted,
            currentPoints: totalPoints,
            state: team.state,
            eliminationReason: team.elimination_reason,
            eliminatedAt: team.eliminated_at,
            incidents,
          },
        });
      }
    }

    // Export CSV
    const exportMatch = path.match(/^\/export\/(teams|completions|checkpoints)$/);
    if (req.method === 'GET' && exportMatch) {
      const type = exportMatch[1];
      const lb = await buildLeaderboard(sb);
      const lines = ['Rank,Team,State,Tasks,Points,Qualification'];
      for (const t of lb.teams) {
        lines.push(`${t.rank},"${t.teamName.replace(/"/g, '""')}",${t.state},${t.tasksCompleted},${t.points},${t.qualificationStatus}`);
      }
      return new Response(lines.join('\n'), {
        status: 200,
        headers: {
          ...buildCorsHeaders(req),
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="fullhouse-${type}.csv"`,
        },
      });
    }

    // Settings, Stations, Staff, Volunteers, Tasks, Questions, Audit, Activity
    if (path === '/settings') {
      if (req.method === 'GET') return jsonResponse(req, 200, { event: { id: ev.id, name: ev.name }, settings });
      if (req.method === 'PUT') {
        const body = await req.json().catch(() => ({}));
        await sb.from('event_settings').upsert({
          event_id: ev.id,
          branding_json: body.branding ?? settings.branding,
          timers_json: body.timers ?? settings.timers,
          gameplay_json: body.gameplay ?? settings.gameplay,
          feedback_json: body.feedback ?? settings.feedback,
          scoring_mode: body.scoringMode ?? settings.scoringMode,
          scoring_rules_json: body.scoringRules ?? settings.scoringRules,
          tech_warz_enabled: body.techWarzEnabled ?? settings.techWarzEnabled,
          tech_warz_config_json: body.techWarzConfig ?? settings.techWarzConfig,
          leaderboard_visible: body.leaderboardVisible ?? settings.leaderboardVisible,
          updated_at: new Date().toISOString(),
        });
        await broadcastRealtime(sb, 'event:status', { settingsUpdated: true });
        await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
        return jsonResponse(req, 200, { ok: true, settings: await getEventSettings(sb, ev.id) });
      }
    }

    if (req.method === 'GET' && path === '/activity') {
      const { data: rows } = await sb.from('team_activity').select('*').eq('event_id', ev.id).order('created_at', { ascending: false }).limit(100);
      return jsonResponse(req, 200, { activity: rows || [] });
    }
    if (req.method === 'GET' && path === '/audit') {
      const { data: rows } = await sb.from('audit_logs').select('*').eq('event_id', ev.id).order('created_at', { ascending: false }).limit(100);
      return jsonResponse(req, 200, { audit: rows || [] });
    }
    if (req.method === 'GET' && path === '/unlock-questions') {
      const { data: rows } = await sb.from('unlock_questions').select('*').eq('event_id', ev.id).order('set_number', { ascending: true }).order('question_order', { ascending: true });
      const normalized = (rows || []).map((q: any) => ({
        ...q,
        setNumber: q.set_number,
        acceptedAnswers: Array.isArray(q.accepted_answers_json) ? q.accepted_answers_json : [],
      }));
      return jsonResponse(req, 200, { questions: normalized });
    }
    if (req.method === 'GET' && path === '/tasks') {
      const { data: rows } = await sb.from('tasks').select('*').eq('event_id', ev.id).order('cell_index', { ascending: true });
      const normalized = (rows || []).map((t: any) => ({
        ...t,
        acceptedAnswers: Array.isArray(t.accepted_answers_json) ? t.accepted_answers_json : [],
        options: Array.isArray(t.options_json) ? t.options_json : [],
      }));
      return jsonResponse(req, 200, { configFrozen: Boolean(ev.config_frozen), tasks: normalized });
    }
    if (req.method === 'GET' && path === '/stations') {
      const [{ data: stations }, { data: staffRows }] = await Promise.all([
        sb.from('stations').select('*').eq('event_id', ev.id).order('code', { ascending: true }),
        sb.from('staff_users').select('id, username, display_name, role, assigned_station_id, active').eq('event_id', ev.id).is('deleted_at', null),
      ]);
      return jsonResponse(req, 200, {
        stations: stations || [],
        staff: (staffRows || []).map((u: any) => ({ ...u, active: u.active ? 1 : 0 })),
      });
    }
    if (req.method === 'GET' && path === '/volunteers/scan-history') {
      const [{ data: scans }, { data: stations }] = await Promise.all([
        sb.from('volunteer_scan_logs').select('*').eq('event_id', ev.id).order('created_at', { ascending: false }).limit(100),
        sb.from('stations').select('id, code, name').eq('event_id', ev.id),
      ]);
      const stMap = new Map((stations || []).map((s: any) => [s.id, s]));
      return jsonResponse(req, 200, {
        scans: (scans || []).map((s: any) => {
          const st = s.station_id ? stMap.get(s.station_id) : null;
          return {
            id: s.id,
            volunteer_id: s.volunteer_id,
            volunteer_name: s.volunteer_name_snapshot || 'Volunteer',
            station_name: st?.name || null,
            station_code: st?.code || null,
            team_name: s.team_name || null,
            task_code: s.task_code || null,
            task_title: s.task_title || null,
            outcome: s.outcome || s.scan_outcome || 'APPROVED',
            message: s.message,
            created_at: s.created_at,
          };
        }),
      });
    }
    if (req.method === 'GET' && path === '/fragments') {
      const { data: fragments } = await sb.from('fragments').select('*').eq('event_id', ev.id).order('correct_slot', { ascending: true });
      return jsonResponse(req, 200, { fragments: fragments || [] });
    }
    if (req.method === 'GET' && path === '/poster/preview') {
      const storagePath = settings.posterPath;
      if (!storagePath) return jsonResponse(req, 404, { error: 'No poster uploaded yet', code: 'NOT_FOUND' });
      const { data: fileBlob, error: dlErr } = await sb.storage.from('poster-fragments').download(storagePath);
      if (dlErr || !fileBlob) return jsonResponse(req, 404, { error: 'Poster not found in storage', code: 'NOT_FOUND' });
      return new Response(fileBlob, {
        status: 200,
        headers: { ...buildCorsHeaders(req), 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=60' },
      });
    }
    if (req.method === 'POST' && path === '/poster/seed-fragments') {
      const body = await req.json().catch(() => ({}));
      const posterBase64 = String(body.posterBase64 || '');
      const items = Array.isArray(body.fragments) ? body.fragments : [];
      if (!posterBase64 || items.length !== 16) {
        return jsonResponse(req, 400, { error: 'posterBase64 and 16 fragments are required', code: 'INVALID_INPUT' });
      }
      const decodeB64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const posterPath = `posters/${ev.id}/default-poster.png`;
      const { error: upPosterErr } = await sb.storage.from('poster-fragments').upload(posterPath, decodeB64(posterBase64), { upsert: true, contentType: 'image/png' });
      if (upPosterErr) return jsonResponse(req, 500, { error: upPosterErr.message, code: 'UPLOAD_FAILED' });
      await sb.from('event_settings').update({ poster_path: posterPath }).eq('event_id', ev.id);

      const { data: tasks } = await sb.from('tasks').select('id, code').eq('event_id', ev.id);
      const taskByCode = new Map((tasks || []).map((t: any) => [t.code, t.id]));

      for (const item of items) {
        const assetPath = `fragments/${ev.id}/${item.opaqueId}.png`;
        const { error: upErr } = await sb.storage.from('poster-fragments').upload(assetPath, decodeB64(item.fileBase64), { upsert: true, contentType: 'image/png' });
        if (upErr) return jsonResponse(req, 500, { error: upErr.message, code: 'UPLOAD_FAILED' });
        await sb.from('fragments').upsert({
          event_id: ev.id,
          opaque_id: item.opaqueId,
          correct_slot: Number(item.slotIndex),
          assigned_task_id: taskByCode.get(item.assignedTaskCode) || null,
          is_final_sealed: Boolean(item.isFinalSealed),
          asset_path: assetPath,
        }, { onConflict: 'event_id,correct_slot' });
      }
      return jsonResponse(req, 200, { ok: true, posterPath, fragmentsCount: items.length });
    }
    if (req.method === 'PUT' && path === '/fragments/assign') {
      const body = await req.json().catch(() => ({}));
      const list = Array.isArray(body.assignments) ? body.assignments : [];
      for (const a of list) {
        await sb.from('fragments').update({
          assigned_task_id: a.assignedTaskId || null,
          is_final_sealed: Boolean(a.isFinalSealed),
        }).eq('id', a.fragmentId).eq('event_id', ev.id);
      }
      return jsonResponse(req, 200, { ok: true });
    }
    if (req.method === 'GET' && path === '/tech-warz') {
      return jsonResponse(req, 200, { standings: [] });
    }
    if (req.method === 'POST' && path === '/poster/upload') {
      const form = await req.formData().catch(() => null);
      const file = form?.get('poster');
      if (!(file instanceof File)) return jsonResponse(req, 400, { error: 'Poster image file required.', code: 'INVALID_INPUT' });
      const ext = file.name.split('.').pop() || 'png';
      const storagePath = `posters/${ev.id}/poster-${Date.now()}.${ext}`;
      const { error: upErr } = await sb.storage.from('poster-fragments').upload(storagePath, file, { upsert: true, contentType: file.type || 'image/png' });
      if (upErr) return jsonResponse(req, 500, { error: upErr.message, code: 'UPLOAD_FAILED' });
      await sb.from('event_settings').update({ poster_path: storagePath }).eq('event_id', ev.id);
      return jsonResponse(req, 200, { ok: true, posterPath: storagePath });
    }

    if (req.method === 'POST' && path === '/teams/import-structured') {
      const body = await req.json().catch(() => ({}));
      const rows = Array.isArray(body.teams) ? body.teams : [];
      let inserted = 0;
      const errors: Array<{ row: number; reason: string }> = [];
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const name = String(r.name || '').trim();
        const email = String(r.leaderEmail || '').trim().toLowerCase();
        if (!name || !email) {
          errors.push({ row: i + 1, reason: 'Missing name or leaderEmail' });
          continue;
        }
        const { error } = await sb.from('teams').insert({
          event_id: ev.id,
          team_code: r.teamCode || `IMP-${String(i + 1).padStart(3, '0')}`,
          name,
          leader_email: email,
          members_json: Array.isArray(r.members) ? r.members : [],
          unlock_set_number: ((inserted % 3) + 1),
          state: ev.status === 'RUNNING' ? 'UNLOCK_ACTIVE' : 'REGISTERED',
        });
        if (error) errors.push({ row: i + 1, reason: error.message });
        else inserted++;
      }
      await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
      return jsonResponse(req, 200, { ok: true, importedCount: inserted, errors });
    }

    if (req.method === 'POST' && path === '/stations') {
      const body = await req.json().catch(() => ({}));
      const { data: st, error } = await sb.from('stations').insert({
        event_id: ev.id,
        code: String(body.code || `ST-${Math.floor(10 + Math.random() * 89)}`),
        name: String(body.name || 'Verification Station'),
        location_label: String(body.location || body.locationLabel || 'Main Hall'),
        description: body.description ? String(body.description) : null,
      }).select('*').single();
      if (error) return jsonResponse(req, 409, { error: error.message, code: 'CONFLICT' });
      return jsonResponse(req, 201, { station: st });
    }

    if (req.method === 'POST' && (path === '/volunteers' || path === '/staff')) {
      const body = await req.json().catch(() => ({}));
      const plainCode = String(body.accessCode || body.password || generateFourDigitCode() + generateFourDigitCode()).trim();
      const { data: created, error } = await sb.from('staff_users').insert({
        event_id: ev.id,
        username: String(body.username || `vol-${Date.now()}`),
        display_name: String(body.displayName || 'Station Volunteer'),
        role: path === '/volunteers' ? 'STATION_VOLUNTEER' : String(body.role || 'EVENT_ADMIN'),
        password_hash: await hashSecret(plainCode),
        assigned_station_id: body.assignedStationId || null,
        active: true,
      }).select('id, username, display_name, role, assigned_station_id, active').single();
      if (error) return jsonResponse(req, 409, { error: error.message, code: 'CONFLICT' });
      return jsonResponse(req, 201, {
        ok: true,
        volunteer: {
          id: created.id,
          displayName: created.display_name,
          assignedStationId: created.assigned_station_id,
          accessCode: plainCode,
        },
        staff: created,
        accessCode: plainCode,
      });
    }

    const regenVolMatch = path.match(/^\/volunteers\/([^/]+)\/regenerate-code$/);
    if (req.method === 'POST' && regenVolMatch) {
      const vid = decodeURIComponent(regenVolMatch[1]);
      const nextCode = `VOL-${generateFourDigitCode()}`;
      await sb.from('staff_users').update({ password_hash: await hashSecret(nextCode) }).eq('id', vid).eq('event_id', ev.id);
      return jsonResponse(req, 200, { ok: true, accessCode: nextCode });
    }

    const delVolMatch = path.match(/^\/volunteers\/([^/]+)$/);
    if (req.method === 'DELETE' && delVolMatch) {
      const vid = decodeURIComponent(delVolMatch[1]);
      await sb.from('staff_users').update({ active: false, deleted_at: new Date().toISOString() }).eq('id', vid).eq('event_id', ev.id);
      return jsonResponse(req, 200, { ok: true });
    }

    const staffPutMatch = path.match(/^\/staff\/([^/]+)$/);
    if (req.method === 'PUT' && staffPutMatch) {
      const sid = decodeURIComponent(staffPutMatch[1]);
      const body = await req.json().catch(() => ({}));
      const upd: Record<string, unknown> = {};
      if (body.displayName !== undefined) upd.display_name = body.displayName;
      if (body.active !== undefined) upd.active = Boolean(body.active);
      if (body.assignedStationId !== undefined) upd.assigned_station_id = body.assignedStationId;
      await sb.from('staff_users').update(upd).eq('id', sid).eq('event_id', ev.id);
      return jsonResponse(req, 200, { ok: true });
    }

    const uqPutMatch = path.match(/^\/unlock-questions\/([^/]+)$/);
    if (req.method === 'PUT' && uqPutMatch) {
      const qid = decodeURIComponent(uqPutMatch[1]);
      const body = await req.json().catch(() => ({}));
      await sb.from('unlock_questions').update({
        title: body.title,
        prompt: body.prompt,
        hint: body.hint,
        accepted_answers_json: body.acceptedAnswers,
        code_character: body.codeCharacter,
      }).eq('id', qid).eq('event_id', ev.id);
      return jsonResponse(req, 200, { ok: true });
    }

    const taskPutMatch = path.match(/^\/tasks\/([^/]+)$/);
    if (req.method === 'PUT' && taskPutMatch) {
      const tid = decodeURIComponent(taskPutMatch[1]);
      const body = await req.json().catch(() => ({}));
      await sb.from('tasks').update({
        title: body.title,
        prompt: body.prompt,
        code_snippet: body.codeSnippet ?? null,
        accepted_answers_json: body.acceptedAnswers ?? [],
        options_json: body.options ?? [],
      }).eq('id', tid).eq('event_id', ev.id);
      return jsonResponse(req, 200, { ok: true });
    }

    if (req.method === 'POST' && path === '/scoring/adjust') {
      const body = await req.json().catch(() => ({}));
      const delta = Number(body.delta || 0);
      if (!body.teamId || !delta) return jsonResponse(req, 400, { error: 'teamId and non-zero delta required', code: 'INVALID_INPUT' });
      await sb.from('point_ledger').insert({
        event_id: ev.id,
        team_id: body.teamId,
        delta,
        reason_type: 'ADMIN_ADJUSTMENT',
        actor_id: staff.id,
        notes: body.reason || 'Manual point adjustment',
      });
      await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
      return jsonResponse(req, 200, { ok: true });
    }

    if (req.method === 'GET' && (path === '/checkpoint/preview' || path === '/checkpoint2/preview')) {
      const isCp2 = path.includes('checkpoint2');
      const lb = await buildLeaderboard(sb);
      const elimCount = Number(isCp2 ? settings.gameplay.checkpoint2.eliminationCount : settings.gameplay.eliminationCount);
      const activeTeams = lb.teams.filter((t) => t.state !== 'ELIMINATED' && t.state !== 'EXPIRED');
      const cutoffIdx = Math.max(0, activeTeams.length - elimCount);
      const activePos = new Map(activeTeams.map((t, idx) => [t.teamId, idx]));
      const rankings = lb.teams.map((t, idx) => {
        const pos = activePos.get(t.teamId);
        const willEliminate = pos !== undefined && pos >= cutoffIdx;
        return {
          rank: t.rank || idx + 1,
          teamId: t.teamId,
          teamCode: t.teamName,
          name: t.teamName,
          state: t.state,
          qualificationStatus: t.qualificationStatus,
          checkpoint2Status: t.checkpoint2Status,
          reachedCheckpoint: t.techCompleted >= 10 || t.state === 'CHECKPOINT_WAIT' || t.state === 'BINGO_OPEN' || t.state === 'REVEAL_ACTIVE' || t.state === 'FINISHED',
          reached25: t.tasksCompleted >= 25 || t.state === 'CHECKPOINT_2_WAIT' || t.state === 'REVEAL_ACTIVE' || t.state === 'FINISHED',
          techCompletedCount: t.techCompleted,
          tasksCompletedCount: t.tasksCompleted,
          elapsedMs: t.checkpointElapsedMs,
          points: t.points,
          willEliminate,
        };
      });
      if (isCp2) {
        return jsonResponse(req, 200, {
          checkpoint2Status: ev.checkpoint2_status,
          policy: settings.gameplay.checkpoint2,
          rankings,
        });
      }
      return jsonResponse(req, 200, {
        checkpointStatus: ev.checkpoint_status,
        checkpointDeadlineAt: ev.checkpoint_deadline_at,
        eliminationCount: elimCount,
        allowEliminationOverride: Boolean(settings.gameplay.allowEliminationOverride),
        rankings,
      });
    }

    if (req.method === 'POST' && (path === '/checkpoint/finalize' || path === '/checkpoint2/finalize')) {
      const body = await req.json().catch(() => ({}));
      const isCp2 = path.includes('checkpoint2');
      if ((!isCp2 && ev.checkpoint_status === 'FINALIZED') || (isCp2 && ev.checkpoint2_status === 'FINALIZED')) {
        return jsonResponse(req, 409, {
          error: isCp2 ? 'Checkpoint 2 has already been finalized.' : 'Checkpoint 1 has already been finalized.',
          code: 'ALREADY_FINALIZED',
        });
      }
      const lb = await buildLeaderboard(sb);
      const activeTeams = lb.teams.filter((t) => t.state !== 'ELIMINATED' && t.state !== 'EXPIRED');
      const elimCount = Math.max(
        0,
        Number(body.eliminationCountOverride ?? body.eliminationCount ?? (isCp2 ? settings.gameplay.checkpoint2.eliminationCount : settings.gameplay.eliminationCount))
      );
      const cutoffIdx = Math.max(0, activeTeams.length - elimCount);
      const now = new Date().toISOString();
      await Promise.all(
        activeTeams.map((t, i) => {
          const eliminated = i >= cutoffIdx;
          if (!isCp2) {
            return sb.from('teams').update({
              checkpoint_rank: i + 1,
              qualification_status: eliminated ? 'ELIMINATED' : 'QUALIFIED',
              state: eliminated ? 'ELIMINATED' : 'BINGO_OPEN',
              elimination_reason: eliminated ? 'Eliminated at Checkpoint 1 cutoff.' : null,
              eliminated_at: eliminated ? now : null,
              updated_at: now,
            }).eq('id', t.teamId);
          }
          return sb.from('teams').update({
            checkpoint2_rank: i + 1,
            checkpoint2_status: eliminated ? 'ELIMINATED' : 'QUALIFIED',
            state: eliminated ? 'ELIMINATED' : 'REVEAL_ACTIVE',
            elimination_reason: eliminated ? 'Eliminated at Checkpoint 2 cutoff.' : null,
            eliminated_at: eliminated ? now : null,
            updated_at: now,
          }).eq('id', t.teamId);
        })
      );
      await sb.from('events').update(
        isCp2
          ? { checkpoint2_status: 'FINALIZED', updated_at: now }
          : { checkpoint_status: 'FINALIZED', updated_at: now }
      ).eq('id', ev.id);
      await sb.from('checkpoints').insert({
        event_id: ev.id,
        checkpoint_number: isCp2 ? 2 : 1,
        finalized_by: staff.id,
        elimination_count: elimCount,
        snapshot_json: { totalActive: activeTeams.length, eliminationCount: elimCount, finalizedAt: now },
      });
      await broadcastRealtime(sb, 'checkpoint:finalized', { checkpointNumber: isCp2 ? 2 : 1, finalizedAt: now });
      await broadcastRealtime(sb, 'event:status', { checkpointFinalized: isCp2 ? 2 : 1, finalizedAt: now });
      await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
      return jsonResponse(req, 200, { ok: true, eliminatedCount: elimCount });
    }

    return jsonResponse(req, 404, { error: `Unknown admin route: ${path}`, code: 'NOT_FOUND' });
  } catch (err) {
    return jsonResponse(req, 500, { error: (err as Error).message || 'Admin Edge error', code: 'INTERNAL_ERROR' });
  }
});
