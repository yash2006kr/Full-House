import {
  broadcastRealtime,
  buildLeaderboard,
  ensureDefaultEvent,
  getAdminClient,
  getEventSettings,
  getRoutePath,
  handleOptions,
  jsonResponse,
  recordActivity,
  requireStaffAuth,
  sha256Hex,
  verifyToken,
  type QrTokenPayload,
} from '../_shared/platform.ts';

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  try {
    const path = getRoutePath(req, 'volunteer');
    const sb = getAdminClient();
    const ev = await ensureDefaultEvent(sb);
    const settings = await getEventSettings(sb, ev.id);

    const authCheck = await requireStaffAuth(req, sb, ['STATION_VOLUNTEER', 'EVENT_ADMIN', 'SUPER_ADMIN']);
    if (!authCheck.ok) {
      return jsonResponse(req, authCheck.status, { error: authCheck.error, code: authCheck.code });
    }
    const staff = authCheck.staff;

    if (req.method === 'GET' && path === '/me') {
      const { data: station } = staff.assigned_station_id
        ? await sb.from('stations').select('id, code, name, location_label').eq('id', staff.assigned_station_id).maybeSingle()
        : { data: null };
      return jsonResponse(req, 200, {
        volunteer: {
          id: staff.id,
          username: staff.username,
          displayName: staff.display_name,
          role: staff.role,
          assignedStationId: staff.assigned_station_id,
          stationName: station?.name || null,
          stationCode: station?.code || null,
        },
      });
    }

    if (req.method === 'GET' && path === '/stations') {
      const { data: stations } = await sb.from('stations').select('*').eq('event_id', ev.id).order('code', { ascending: true });
      return jsonResponse(req, 200, {
        assignedStationId: staff.assigned_station_id,
        stations: (stations || []).map((s: any) => ({
          id: s.id,
          code: s.code,
          name: s.name,
          location: s.location_label,
          description: s.description,
        })),
      });
    }

    if (req.method === 'GET' && path === '/history') {
      const { data: rows } = await sb
        .from('volunteer_scan_logs')
        .select('*')
        .eq('event_id', ev.id)
        .eq('volunteer_id', staff.id)
        .order('created_at', { ascending: false })
        .limit(100);
      const list = (rows || []).map((r: any) => ({
        id: r.id,
        teamName: r.team_name,
        taskCode: r.task_code,
        taskTitle: r.task_title,
        outcome: r.outcome || r.scan_outcome,
        message: r.message,
        createdAt: r.created_at,
      }));
      return jsonResponse(req, 200, {
        approvedScans: list.filter((r) => r.outcome === 'APPROVED'),
        otherScans: list.filter((r) => r.outcome !== 'APPROVED'),
        allScans: list,
      });
    }

    if (req.method === 'GET' && path === '/teams/search') {
      const url = new URL(req.url);
      const q = (url.searchParams.get('q') || '').trim();
      let query = sb.from('teams').select('id, team_code, name, state').eq('event_id', ev.id).order('name', { ascending: true }).limit(30);
      if (q) query = query.or(`name.ilike.%${q}%,team_code.ilike.%${q}%`);
      const { data: teams } = await query;
      return jsonResponse(req, 200, { teams: teams || [] });
    }

    const eligMatch = path.match(/^\/team\/([^/]+)\/eligible$/);
    if (req.method === 'GET' && eligMatch) {
      const teamId = decodeURIComponent(eligMatch[1]);
      const stationId = new URL(req.url).searchParams.get('stationId') || staff.assigned_station_id;
      const [{ data: tasks }, { data: comps }] = await Promise.all([
        sb.from('tasks').select('*').eq('event_id', ev.id).eq('validation_type', 'PHYSICAL'),
        sb.from('task_completions').select('task_id').eq('team_id', teamId).eq('revoked', false),
      ]);
      const done = new Set((comps || []).map((c: any) => c.task_id));
      const eligible = (tasks || []).filter((t: any) => !done.has(t.id) && (!stationId || t.station_id === stationId));
      return jsonResponse(req, 200, { tasks: eligible });
    }

    // Shared atomic task verification handler for both QR scan & manual station approval
    async function completePhysicalTask(params: { teamId: string; taskId: string; stationId: string | null; qrTokenId: string | null; notes?: string }) {
      const [{ data: team }, { data: task }] = await Promise.all([
        sb.from('teams').select('*').eq('id', params.teamId).eq('event_id', ev.id).maybeSingle(),
        sb.from('tasks').select('*').eq('id', params.taskId).eq('event_id', ev.id).maybeSingle(),
      ]);
      if (!team || !task) {
        return { status: 404, body: { error: 'Team or task not found.', code: 'NOT_FOUND' } };
      }
      if (team.state === 'ELIMINATED' || team.state === 'EXPIRED') {
        return { status: 403, body: { error: 'Team is eliminated or expired.', code: 'TEAM_INACTIVE' } };
      }

      const { data: existingComp } = await sb
        .from('task_completions')
        .select('id')
        .eq('team_id', team.id)
        .eq('task_id', task.id)
        .eq('revoked', false)
        .maybeSingle();

      const now = new Date().toISOString();
      if (existingComp) {
        return { status: 200, body: { ok: true, duplicate: true, message: `${team.name} already verified for ${task.code}.`, teamName: team.name, taskCode: task.code } };
      }

      await sb.from('task_completions').upsert({
        team_id: team.id,
        task_id: task.id,
        completed_by_type: 'VOLUNTEER',
        verifier_id: staff.id,
        notes: params.notes || 'Volunteer station verification',
        revoked: false,
        completed_at: now,
      }, { onConflict: 'team_id,task_id' });

      await sb.from('volunteer_approvals').insert({
        event_id: ev.id,
        team_id: team.id,
        task_id: task.id,
        station_id: params.stationId,
        volunteer_id: staff.id,
        volunteer_name_snapshot: staff.display_name,
        decision: 'APPROVED',
        notes: params.notes || null,
        qr_token_id: params.qrTokenId,
      });

      const pts = task.points_override ?? (task.category === 'TECHNICAL' ? settings.scoringRules.technicalTaskPoints : settings.scoringRules.funTaskPoints);
      if (pts > 0) {
        await sb.from('point_ledger').insert({
          event_id: ev.id,
          team_id: team.id,
          delta: pts,
          reason_type: 'TASK_COMPLETED',
          reference_id: task.id,
          actor_id: staff.id,
          notes: `Station approved ${task.code}`,
        });
      }

      const { data: frag } = await sb.from('fragments').select('id, is_final_sealed').eq('event_id', ev.id).eq('assigned_task_id', task.id).maybeSingle();
      if (frag && !frag.is_final_sealed) {
        await sb.from('fragment_unlocks').upsert({ team_id: team.id, fragment_id: frag.id }, { onConflict: 'team_id,fragment_id' });
      }

      await sb.from('volunteer_scan_logs').insert({
        event_id: ev.id,
        volunteer_id: staff.id,
        volunteer_name_snapshot: staff.display_name,
        station_id: params.stationId,
        team_id: team.id,
        task_id: task.id,
        qr_token_id: params.qrTokenId,
        team_name: team.name,
        task_code: task.code,
        task_title: task.title,
        outcome: 'APPROVED',
        scan_outcome: 'APPROVED',
        message: `Approved ${task.code} for ${team.name}`,
      });

      await recordActivity(sb, ev.id, team.id, 'VOLUNTEER_APPROVED', `${staff.display_name} verified ${task.code} for ${team.name}.`);
      await broadcastRealtime(sb, 'team:state', { teamId: team.id });
      await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));
      return {
        status: 200,
        body: { ok: true, message: `Verified ${task.code} for ${team.name}!`, teamName: team.name, taskCode: task.code, taskTitle: task.title },
      };
    }

    if (req.method === 'POST' && path === '/scan') {
      if (ev.status !== 'RUNNING') return jsonResponse(req, 409, { error: 'Event is not running.', code: 'EVENT_NOT_RUNNING' });
      const body = await req.json().catch(() => ({}));
      const rawQr = String(body.qrToken || body.token || '').trim();
      const parsed = await verifyToken<QrTokenPayload>(rawQr);
      if (!parsed || parsed.kind !== 'qr_verify') {
        return jsonResponse(req, 400, { error: 'Invalid or expired QR verification token.', code: 'INVALID_QR' });
      }
      const tokenHash = await sha256Hex(rawQr);
      const { data: qrRow } = await sb
        .from('qr_verification_tokens')
        .select('*')
        .eq('token_hash', tokenHash)
        .maybeSingle();
      if (!qrRow || qrRow.revoked || qrRow.consumed_at) {
        return jsonResponse(req, 409, { error: 'QR token has already been used or revoked.', code: 'QR_ALREADY_USED' });
      }
      await sb.from('qr_verification_tokens').update({ consumed_at: new Date().toISOString(), consumed_by_volunteer_id: staff.id }).eq('id', qrRow.id);
      const res = await completePhysicalTask({
        teamId: parsed.teamId,
        taskId: parsed.taskId,
        stationId: qrRow.station_id || staff.assigned_station_id,
        qrTokenId: qrRow.id,
        notes: 'QR scan verification',
      });
      return jsonResponse(req, res.status, res.body);
    }

    if (req.method === 'POST' && path === '/approve') {
      if (ev.status !== 'RUNNING') return jsonResponse(req, 409, { error: 'Event is not running.', code: 'EVENT_NOT_RUNNING' });
      const body = await req.json().catch(() => ({}));
      const res = await completePhysicalTask({
        teamId: String(body.teamId || ''),
        taskId: String(body.taskId || ''),
        stationId: body.stationId || staff.assigned_station_id,
        qrTokenId: null,
        notes: body.notes ? String(body.notes) : 'Manual station approval',
      });
      return jsonResponse(req, res.status, res.body);
    }

    return jsonResponse(req, 404, { error: `Unknown volunteer route: ${path}`, code: 'NOT_FOUND' });
  } catch (err) {
    return jsonResponse(req, 500, { error: (err as Error).message || 'Volunteer Edge error', code: 'INTERNAL_ERROR' });
  }
});
