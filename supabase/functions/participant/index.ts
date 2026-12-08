import {
  broadcastRealtime,
  buildCorsHeaders,
  buildLeaderboard,
  buildPublicInfo,
  computeTeamPoints,
  ensureDefaultEvent,
  generateShortQrCode,
  getAdminClient,
  getEventSettings,
  getRoutePath,
  handleOptions,
  jsonResponse,
  recordActivity,
  requireStaffAuth,
  requireTeamAuth,
  sha256Hex,
  signToken,
  validateSubmittedAnswer,
} from '../_shared/platform.ts';
import { buildTeamFullState } from '../_shared/teamState.ts';

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  try {
    const path = getRoutePath(req, 'participant');
    const sb = getAdminClient();
    const ev = await ensureDefaultEvent(sb);
    const settings = await getEventSettings(sb, ev.id);

    // Public info (unauthenticated landing & countdown)
    if (req.method === 'GET' && path === '/event/public-info') {
      return jsonResponse(req, 200, await buildPublicInfo(sb));
    }

    // Fragment image streaming (reads from Supabase Storage bucket `poster-fragments` with auth check)
    const fragMatch = path.match(/^\/fragments\/([^/]+)\/image$/);
    if (req.method === 'GET' && fragMatch) {
      const opaqueId = decodeURIComponent(fragMatch[1]);
      const teamCheck = await requireTeamAuth(req, sb);
      const staffCheck = teamCheck.ok ? null : await requireStaffAuth(req, sb);
      if (!teamCheck.ok && (!staffCheck || !staffCheck.ok)) {
        return jsonResponse(req, 401, { error: 'Unauthorized fragment access', code: 'UNAUTHORIZED' });
      }
      const { data: frag } = await sb
        .from('fragments')
        .select('*')
        .eq('event_id', ev.id)
        .eq('opaque_id', opaqueId)
        .maybeSingle();
      if (!frag) return jsonResponse(req, 404, { error: 'Fragment not found', code: 'NOT_FOUND' });

      if (teamCheck.ok) {
        const { data: unlock } = await sb
          .from('fragment_unlocks')
          .select('id')
          .eq('team_id', teamCheck.team.id)
          .eq('fragment_id', frag.id)
          .maybeSingle();
        if (!unlock) {
          return jsonResponse(req, 403, { error: 'Fragment not unlocked by your team yet', code: 'FORBIDDEN' });
        }
      }

      const { data: fileBlob, error: dlErr } = await sb.storage.from('poster-fragments').download(frag.asset_path);
      if (dlErr || !fileBlob) {
        return jsonResponse(req, 404, { error: 'Fragment asset missing in storage', code: 'ASSET_MISSING' });
      }
      return new Response(fileBlob, {
        status: 200,
        headers: {
          ...buildCorsHeaders(req),
          'Content-Type': 'image/png',
          'Cache-Control': 'private, max-age=120',
        },
      });
    }

    // All remaining routes require authenticated team session
    const teamCheck = await requireTeamAuth(req, sb);
    if (!teamCheck.ok) {
      return jsonResponse(req, teamCheck.status, { error: teamCheck.error, code: teamCheck.code });
    }
    const team = teamCheck.team;

    if (req.method === 'GET' && path === '/team/state') {
      return jsonResponse(req, 200, await buildTeamFullState(sb, team.id));
    }

    if (req.method === 'POST' && path === '/team/readiness') {
      const body = await req.json().catch(() => ({}));
      const ready = body.ready !== false;
      const now = new Date().toISOString();
      await sb.from('teams').update({ round1_ready: ready, round1_ready_at: ready ? now : null, updated_at: now }).eq('id', team.id);
      await sb.from('team_readiness').upsert({ team_id: team.id, event_id: ev.id, ready, ready_at: ready ? now : null, updated_at: now });
      await broadcastRealtime(sb, 'team:state', { teamId: team.id });
      await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
      return jsonResponse(req, 200, { ok: true, ready, state: await buildTeamFullState(sb, team.id) });
    }

    if (req.method === 'POST' && path === '/team/tab-warning') {
      if (ev.status !== 'RUNNING' || ['REGISTERED', 'FINISHED', 'ELIMINATED', 'EXPIRED'].includes(team.state)) {
        return jsonResponse(req, 200, { recorded: false, warningNumber: team.tab_warning_count, maxWarnings: 3, eliminated: team.state === 'ELIMINATED' });
      }
      if (!settings.gameplay.penalties.tabMonitoringEnabled) {
        return jsonResponse(req, 200, { recorded: false, warningNumber: team.tab_warning_count, maxWarnings: 3, eliminated: false });
      }
      const body = await req.json().catch(() => ({}));
      const relevantRound = String(body.relevantRound || team.state);
      const idempotencyKey = body.idempotencyKey ? String(body.idempotencyKey) : null;
      if (idempotencyKey) {
        const { data: dup } = await sb
          .from('team_tab_warnings')
          .select('warning_number, penalty_applied, previous_score, new_score')
          .eq('team_id', team.id)
          .eq('idempotency_key', idempotencyKey)
          .maybeSingle();
        if (dup) {
          return jsonResponse(req, 200, {
            recorded: false,
            duplicate: true,
            warningNumber: dup.warning_number,
            maxWarnings: 3,
            eliminated: team.state === 'ELIMINATED',
            penaltyApplied: dup.penalty_applied,
            previousScore: dup.previous_score,
            newScore: dup.new_score,
          });
        }
      }

      const nextWarning = Math.min(3, Number(team.tab_warning_count || 0) + 1);
      const { total: prevScore } = await computeTeamPoints(sb, ev.id, team.id, settings.gameplay.penalties.allowNegativeScore);
      const penalty = Math.max(0, Number(settings.gameplay.penalties.tabSwitchPenaltyPoints || 0));
      const newScore = settings.gameplay.penalties.allowNegativeScore ? prevScore - penalty : Math.max(0, prevScore - penalty);
      const eliminated = nextWarning >= 3;
      const now = new Date().toISOString();

      await sb.from('team_tab_warnings').insert({
        event_id: ev.id,
        team_id: team.id,
        session_id: teamCheck.auth.sessionId,
        warning_number: nextWarning,
        detection_type: 'VISIBILITY_HIDDEN',
        relevant_round: relevantRound,
        penalty_applied: penalty,
        resulting_warning_count: nextWarning,
        previous_score: prevScore,
        new_score: newScore,
        idempotency_key: idempotencyKey,
      });
      await sb.from('warning_events').insert({
        event_id: ev.id,
        team_id: team.id,
        session_id: teamCheck.auth.sessionId,
        warning_number: nextWarning,
        detection_type: 'VISIBILITY_HIDDEN',
        relevant_round: relevantRound,
        penalty_applied: penalty,
        resulting_warning_count: nextWarning,
        idempotency_key: idempotencyKey,
      });
      if (penalty > 0) {
        await sb.from('point_ledger').insert({
          event_id: ev.id,
          team_id: team.id,
          delta: -penalty,
          reason_type: 'TAB_SWITCH_PENALTY',
          penalty_type: 'TAB_SWITCH',
          previous_score: prevScore,
          new_score: newScore,
          notes: `Tab switch warning ${nextWarning}/3`,
        });
      }

      const updateFields: Record<string, unknown> = { tab_warning_count: nextWarning, updated_at: now };
      if (eliminated) {
        updateFields.state = 'ELIMINATED';
        updateFields.qualification_status = 'ELIMINATED';
        updateFields.elimination_reason = 'Disqualified after 3 tab-switch warnings.';
        updateFields.eliminated_at = now;
      }
      await sb.from('teams').update(updateFields).eq('id', team.id);
      await recordActivity(sb, ev.id, team.id, 'TAB_WARNING', `${team.name} triggered tab-switch warning ${nextWarning}/3.`);
      await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
      await broadcastRealtime(sb, 'team:state', { teamId: team.id });

      return jsonResponse(req, 200, {
        recorded: true,
        warningNumber: nextWarning,
        maxWarnings: 3,
        eliminated,
        penaltyApplied: penalty,
        previousScore: prevScore,
        newScore,
      });
    }

    if (req.method === 'POST' && path === '/unlock/answer') {
      if (ev.status !== 'RUNNING') {
        return jsonResponse(req, 409, { error: 'Event is not currently running.', code: 'EVENT_NOT_RUNNING' });
      }
      if (team.state === 'ELIMINATED' || team.state === 'EXPIRED') {
        return jsonResponse(req, 403, { error: 'Your team is no longer active.', code: 'TEAM_INACTIVE' });
      }
      const body = await req.json().catch(() => ({}));
      const questionId = String(body.questionId || '');
      const answer = String(body.answer || '');
      const { data: q } = await sb.from('unlock_questions').select('*').eq('id', questionId).eq('event_id', ev.id).maybeSingle();
      if (!q) return jsonResponse(req, 404, { error: 'Question not found.', code: 'NOT_FOUND' });

      const accepted = Array.isArray(q.accepted_answers_json) ? q.accepted_answers_json : [];
      const correct = validateSubmittedAnswer(answer, accepted, 'TEXT', q.normalization_json || {});

      await sb.from('unlock_attempts').insert({
        team_id: team.id,
        question_id: q.id,
        submitted_answer: answer,
        is_correct: correct,
        idempotency_key: body.idempotencyKey || null,
      });

      let penaltyApplied = 0;
      if (correct) {
        if (settings.scoringRules.unlockQuestionPoints > 0) {
          await sb.from('point_ledger').insert({
            event_id: ev.id,
            team_id: team.id,
            delta: settings.scoringRules.unlockQuestionPoints,
            reason_type: 'UNLOCK_QUESTION_SOLVED',
            reference_id: q.id,
            notes: `Solved Round 1 question ${q.question_order}`,
          });
        }
        await recordActivity(sb, ev.id, team.id, 'UNLOCK_SOLVED', `${team.name} cracked riddle #${q.question_order}.`);
      } else if (settings.gameplay.penalties.applyRetryPenaltyInRound1 && settings.gameplay.penalties.questionRetryPenaltyPoints > 0) {
        penaltyApplied = settings.gameplay.penalties.questionRetryPenaltyPoints;
        await sb.from('point_ledger').insert({
          event_id: ev.id,
          team_id: team.id,
          delta: -penaltyApplied,
          reason_type: 'QUESTION_RETRY_PENALTY',
          penalty_type: 'RETRY',
          reference_id: q.id,
          notes: `Wrong Round 1 attempt on #${q.question_order}`,
        });
      }

      const nextState = await buildTeamFullState(sb, team.id);
      await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
      return jsonResponse(req, 200, {
        ok: true,
        correct,
        revealedChar: correct ? q.code_character : null,
        nextQuestionOrder: nextState.round1.currentQuestionOrder,
        allSolved: nextState.round1.allSolved,
        isRetryPenalty: !correct && penaltyApplied > 0,
        penaltyApplied,
        newScore: nextState.team.points,
        message: correct ? `Correct! Revealed character: ${q.code_character}` : 'Incorrect answer. Try again!',
        state: nextState,
      });
    }

    if (req.method === 'POST' && path === '/unlock/code') {
      if (ev.status !== 'RUNNING') {
        return jsonResponse(req, 409, { error: 'Event must be running to unlock Round 2.', code: 'EVENT_NOT_RUNNING' });
      }
      const body = await req.json().catch(() => ({}));
      const submitted = String(body.code || '').trim().toUpperCase();
      const { data: qs } = await sb
        .from('unlock_questions')
        .select('code_character, question_order')
        .eq('event_id', ev.id)
        .eq('set_number', team.unlock_set_number)
        .order('question_order', { ascending: true });
      const expected = (qs || []).map((q: any) => String(q.code_character).trim().toUpperCase()).join('');
      if (!expected || submitted !== expected) {
        return jsonResponse(req, 200, { unlocked: false, message: 'Passcode does not match your dossier sequence.' });
      }
      const now = new Date().toISOString();
      await sb
        .from('teams')
        .update({
          state: 'BINGO_SEQUENTIAL',
          unlock_completed_at: team.unlock_completed_at || now,
          updated_at: now,
        })
        .eq('id', team.id);
      await recordActivity(sb, ev.id, team.id, 'GRID_UNLOCKED', `${team.name} unlocked Round 2 Bingo Grid.`);
      await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
      return jsonResponse(req, 200, { unlocked: true, message: 'Bingo Grid unlocked!', state: await buildTeamFullState(sb, team.id) });
    }

    const qrMatch = path.match(/^\/tasks\/([^/]+)\/qr-token$/);
    if (req.method === 'POST' && qrMatch) {
      if (ev.status !== 'RUNNING') {
        return jsonResponse(req, 409, { error: 'Event is not running.', code: 'EVENT_NOT_RUNNING' });
      }
      if (team.state === 'ELIMINATED' || team.state === 'EXPIRED') {
        return jsonResponse(req, 403, { error: 'Team is eliminated or expired.', code: 'TEAM_INACTIVE' });
      }

      const taskId = decodeURIComponent(qrMatch[1]);
      const { data: task } = await sb.from('tasks').select('*').eq('id', taskId).eq('event_id', ev.id).maybeSingle();
      if (!task) return jsonResponse(req, 404, { error: 'Task not found', code: 'NOT_FOUND' });
      if (task.validation_type !== 'PHYSICAL') {
        return jsonResponse(req, 400, { error: 'QR verification is only for physical/fun tasks.', code: 'NOT_PHYSICAL_TASK' });
      }
      if (!['BINGO_OPEN', 'REVEAL_ACTIVE', 'FINISHED'].includes(team.state)) {
        return jsonResponse(req, 409, { error: 'This task is locked until Checkpoint 1 completes.', code: 'TASK_LOCKED' });
      }

      const { data: existingComp } = await sb
        .from('task_completions')
        .select('id')
        .eq('team_id', team.id)
        .eq('task_id', task.id)
        .eq('revoked', false)
        .maybeSingle();
      if (existingComp) {
        return jsonResponse(req, 409, { error: 'This task is already verified and completed.', code: 'ALREADY_COMPLETED' });
      }

      const qrToken = generateShortQrCode(20);
      const tokenHash = await sha256Hex(qrToken);
      const expiresAt = new Date(Date.now() + 180_000).toISOString();

      const { error: qrInsertErr } = await sb.from('qr_verification_tokens').insert({
        event_id: ev.id,
        team_id: team.id,
        task_id: task.id,
        station_id: task.station_id,
        token_jti: qrToken,
        token_hash: tokenHash,
        expires_at: expiresAt,
      });
      if (qrInsertErr) {
        return jsonResponse(req, 500, { error: qrInsertErr.message || 'Unable to store verification QR token', code: 'QR_CREATE_FAILED' });
      }

      const { data: station } = task.station_id
        ? await sb.from('stations').select('code, name, location_label').eq('id', task.station_id).maybeSingle()
        : { data: null };

      return jsonResponse(req, 200, {
        qrToken,
        expiresAt,
        ttlSeconds: 180,
        taskCode: task.code,
        taskTitle: task.title,
        station: station ? { code: station.code, name: station.name, location: station.location_label } : null,
      });
    }

    const ansMatch = path.match(/^\/tasks\/([^/]+)\/answer$/);
    if (req.method === 'POST' && ansMatch) {
      if (ev.status !== 'RUNNING') return jsonResponse(req, 409, { error: 'Event is not running.', code: 'EVENT_NOT_RUNNING' });
      if (team.state === 'ELIMINATED' || team.state === 'EXPIRED') return jsonResponse(req, 403, { error: 'Team inactive.', code: 'TEAM_INACTIVE' });

      const taskId = decodeURIComponent(ansMatch[1]);
      const body = await req.json().catch(() => ({}));
      const answer = String(body.answer || '');
      const { data: task } = await sb.from('tasks').select('*').eq('id', taskId).eq('event_id', ev.id).maybeSingle();
      if (!task) return jsonResponse(req, 404, { error: 'Task not found', code: 'NOT_FOUND' });
      if (task.validation_type === 'PHYSICAL') {
        return jsonResponse(req, 400, { error: 'Physical station task requires volunteer QR approval.', code: 'PHYSICAL_TASK' });
      }

      const accepted = Array.isArray(task.accepted_answers_json) ? task.accepted_answers_json : [];
      const correct = validateSubmittedAnswer(answer, accepted, task.validation_type, task.normalization_json || {});

      await sb.from('task_attempts').insert({
        team_id: team.id,
        task_id: task.id,
        submitted_answer: answer,
        is_correct: correct,
        idempotency_key: body.idempotencyKey || null,
      });

      let releasedFragmentOpaqueId: string | null = null;
      let penaltyApplied = 0;

      if (correct) {
        const now = new Date().toISOString();
        await sb.from('task_completions').upsert({
          team_id: team.id,
          task_id: task.id,
          completed_by_type: 'TEAM_ANSWER',
          revoked: false,
          completed_at: now,
        }, { onConflict: 'team_id,task_id' });

        const pts = task.points_override ?? (task.category === 'TECHNICAL' ? settings.scoringRules.technicalTaskPoints : settings.scoringRules.funTaskPoints);
        if (pts > 0) {
          await sb.from('point_ledger').insert({
            event_id: ev.id,
            team_id: team.id,
            delta: pts,
            reason_type: 'TASK_COMPLETED',
            reference_id: task.id,
            notes: `Solved ${task.code}`,
          });
        }

        // Check if fragment unlocked
        const { data: frag } = await sb
          .from('fragments')
          .select('id, opaque_id, is_final_sealed')
          .eq('event_id', ev.id)
          .eq('assigned_task_id', task.id)
          .maybeSingle();
        if (frag && !frag.is_final_sealed) {
          await sb.from('fragment_unlocks').upsert({ team_id: team.id, fragment_id: frag.id }, { onConflict: 'team_id,fragment_id' });
          releasedFragmentOpaqueId = frag.opaque_id;
        }

        // Check checkpoint / 25-complete transition
        const { count: compCount } = await sb
          .from('task_completions')
          .select('id', { count: 'exact', head: true })
          .eq('team_id', team.id)
          .eq('revoked', false);
        const { count: seqTotal } = await sb
          .from('tasks')
          .select('id', { count: 'exact', head: true })
          .eq('event_id', ev.id)
          .not('sequential_order', 'is', null);
        if (team.state === 'BINGO_SEQUENTIAL' && (compCount || 0) >= (seqTotal || 5)) {
          await sb.from('teams').update({
            state: 'CHECKPOINT_WAIT',
            checkpoint_reached_at: team.checkpoint_reached_at || now,
            updated_at: now,
          }).eq('id', team.id);
        } else if (team.state === 'BINGO_OPEN' && (compCount || 0) >= 25) {
          await sb.from('teams').update({
            state: 'REVEAL_ACTIVE',
            checkpoint2_reached_at: team.checkpoint2_reached_at || now,
            updated_at: now,
          }).eq('id', team.id);
          const { data: sealedFrags } = await sb.from('fragments').select('id').eq('event_id', ev.id);
          for (const sf of sealedFrags || []) {
            await sb.from('fragment_unlocks').upsert({ team_id: team.id, fragment_id: sf.id }, { onConflict: 'team_id,fragment_id' });
          }
        }
        await recordActivity(sb, ev.id, team.id, 'TASK_COMPLETED', `${team.name} completed ${task.code}.`);
      } else if (settings.gameplay.penalties.applyRetryPenaltyInRound2 && settings.gameplay.penalties.questionRetryPenaltyPoints > 0) {
        penaltyApplied = settings.gameplay.penalties.questionRetryPenaltyPoints;
        await sb.from('point_ledger').insert({
          event_id: ev.id,
          team_id: team.id,
          delta: -penaltyApplied,
          reason_type: 'QUESTION_RETRY_PENALTY',
          penalty_type: 'RETRY',
          reference_id: task.id,
          notes: `Wrong answer on ${task.code}`,
        });
      }

      const nextState = await buildTeamFullState(sb, team.id);
      const taskEntry = nextState.round2.tasks.find((t: any) => t.id === task.id);
      await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
      return jsonResponse(req, 200, {
        ok: true,
        correct,
        attemptsUsed: taskEntry?.attemptsUsed ?? 0,
        maxRetries: task.max_retries,
        isRetryPenalty: !correct && penaltyApplied > 0,
        penaltyApplied,
        newScore: nextState.team.points,
        message: correct ? `${task.code} verified & completed!` : 'Incorrect answer.',
        sideEffects: { releasedFragmentOpaqueId },
        state: nextState,
      });
    }

    if (req.method === 'PUT' && path === '/reveal/placements') {
      const body = await req.json().catch(() => ({}));
      const placements = Array.isArray(body.placements) ? body.placements : [];
      await sb.from('puzzle_placements').delete().eq('team_id', team.id);
      const { data: frags } = await sb.from('fragments').select('id, opaque_id').eq('event_id', ev.id);
      const fragByOpaque = new Map((frags || []).map((f: any) => [f.opaque_id, f.id]));
      const rows = placements
        .map((p: any) => {
          const fid = fragByOpaque.get(p.opaqueId);
          if (!fid) return null;
          return {
            team_id: team.id,
            slot_index: Number(p.slotIndex),
            fragment_id: fid,
            rotation_deg: Number(p.rotationDeg || 0),
            mirror_h: Boolean(p.mirrorH),
            mirror_v: Boolean(p.mirrorV),
          };
        })
        .filter(Boolean);
      if (rows.length > 0) await sb.from('puzzle_placements').insert(rows);
      return jsonResponse(req, 200, { ok: true, state: await buildTeamFullState(sb, team.id) });
    }

    if (req.method === 'POST' && path === '/reveal/submit') {
      if (ev.status !== 'RUNNING') return jsonResponse(req, 409, { error: 'Event not running.', code: 'EVENT_NOT_RUNNING' });
      const { data: placements } = await sb.from('puzzle_placements').select('slot_index, fragment_id, rotation_deg, mirror_h, mirror_v').eq('team_id', team.id);
      const { data: frags } = await sb.from('fragments').select('id, correct_slot').eq('event_id', ev.id);
      const slotMap = new Map((frags || []).map((f: any) => [f.id, Number(f.correct_slot)]));
      const allPlaced = (placements || []).length >= 16;
      const correctCount = (placements || []).filter(
        (p: any) => slotMap.get(p.fragment_id) === Number(p.slot_index) && (p.rotation_deg % 360) === 0 && !p.mirror_h && !p.mirror_v
      ).length;
      const allCorrect = allPlaced && correctCount === 16;
      if (!allCorrect) {
        return jsonResponse(req, 200, {
          ok: true,
          correct: false,
          valid: false,
          correctSlotsCount: correctCount,
          message: 'Poster assembly does not match yet. Check tile positions.',
        });
      }
      const now = new Date().toISOString();
      await sb.from('teams').update({ state: 'FINISHED', finished_at: team.finished_at || now, updated_at: now }).eq('id', team.id);

      // Atomic first-winner claim when winner_team_id is still null
      const { data: claimed } = await sb
        .from('events')
        .update({ winner_team_id: team.id, won_at: now, winner_confirmed_by_host: settings.gameplay.winnerPolicyMode === 'DIGITAL_FIRST_VALID', updated_at: now })
        .eq('id', ev.id)
        .is('winner_team_id', null)
        .select('id, winner_team_id');
      const isWinner = Boolean(claimed && claimed.length > 0);
      await recordActivity(sb, ev.id, team.id, 'POSTER_COMPLETED', `${team.name} completed the 16-fragment FULL HOUSE reveal!`);
      await broadcastRealtime(sb, 'winner:declared', { teamId: team.id, teamName: team.name });
      await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
      return jsonResponse(req, 200, {
        ok: true,
        correct: true,
        valid: true,
        isWinner,
        correctSlotsCount: 16,
        state: await buildTeamFullState(sb, team.id),
      });
    }

    if (req.method === 'POST' && path === '/feedback') {
      const body = await req.json().catch(() => ({}));
      await sb.from('feedback_responses').upsert({
        team_id: team.id,
        responses_json: body.responses || body,
      }, { onConflict: 'team_id' });
      return jsonResponse(req, 200, { ok: true });
    }

    return jsonResponse(req, 404, { error: `Unknown participant route: ${path}`, code: 'NOT_FOUND' });
  } catch (err) {
    return jsonResponse(req, 500, { error: (err as Error).message || 'Participant Edge error', code: 'INTERNAL_ERROR' });
  }
});
