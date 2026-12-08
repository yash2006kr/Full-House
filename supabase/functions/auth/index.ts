import {
  broadcastRealtime,
  buildLeaderboard,
  ensureDefaultEvent,
  getAdminClient,
  getRoutePath,
  handleOptions,
  hashSecret,
  jsonResponse,
  recordActivity,
  requireStaffAuth,
  requireTeamAuth,
  sha256Hex,
  signToken,
  timingSafeEqualStr,
  verifySecret,
  verifyToken,
  extractFhToken,
  type StaffTokenPayload,
  type TeamTokenPayload,
} from '../_shared/platform.ts';

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  try {
    const path = getRoutePath(req, 'auth');
    const sb = getAdminClient();
    const ev = await ensureDefaultEvent(sb);

    // POST /team — Team Leader Email + Common 4-Digit Event Access Code
    if (req.method === 'POST' && path === '/team') {
      const body = await req.json().catch(() => ({}));
      const submittedEmail = String(body.leaderEmail ?? '').trim().toLowerCase();
      const submittedCode = String(body.accessCode ?? body.pin ?? '').trim();

      if (!submittedEmail || !submittedCode) {
        return jsonResponse(req, 400, {
          error: 'Team Leader Email and Common 4-Digit Access Code are required.',
          code: 'INVALID_INPUT',
        });
      }
      if (!/^\d{4}$/.test(submittedCode)) {
        return jsonResponse(req, 400, {
          error: 'Common Team Access Code must be exactly 4 digits.',
          code: 'INVALID_CODE_FORMAT',
        });
      }

      const { data: candidates } = await sb
        .from('teams')
        .select('*')
        .eq('event_id', ev.id)
        .ilike('leader_email', submittedEmail);

      const team = (candidates || [])[0];
      if (!team) {
        return jsonResponse(req, 401, {
          error: 'Invalid Team Leader Email or Common Team Access Code.',
          code: 'INVALID_CREDENTIALS',
        });
      }

      let codeValid = await verifySecret(submittedCode, ev.common_access_code_hash);
      if (!codeValid && !ev.common_access_code_hash) {
        const initialCode = Deno.env.get('FH_INITIAL_TEAM_ACCESS_CODE')?.trim();
        if (initialCode && timingSafeEqualStr(submittedCode, initialCode)) {
          codeValid = true;
        }
      }
      if (!codeValid) {
        return jsonResponse(req, 401, {
          error: 'Invalid Team Leader Email or Common Team Access Code.',
          code: 'INVALID_CREDENTIALS',
        });
      }

      const now = new Date().toISOString();
      if (ev.status === 'RUNNING' && team.state === 'REGISTERED') {
        await sb
          .from('teams')
          .update({ state: 'UNLOCK_ACTIVE', unlock_started_at: team.unlock_started_at || now, updated_at: now })
          .eq('id', team.id);
      }

      const rawSessionSeed = crypto.randomUUID() + crypto.randomUUID();
      const tokenHash = await sha256Hex(rawSessionSeed);
      const { data: sessionRow, error: sessErr } = await sb
        .from('team_sessions')
        .insert({
          team_id: team.id,
          token_hash: tokenHash,
          device_info: body.deviceInfo ? String(body.deviceInfo).slice(0, 120) : 'Web Browser',
          revoked: false,
          last_seen_at: now,
        })
        .select('id')
        .single();
      if (sessErr || !sessionRow) {
        return jsonResponse(req, 500, { error: 'Failed to create team session', code: 'SESSION_CREATE_FAILED' });
      }

      await sb
        .from('teams')
        .update({
          logged_in_at: team.logged_in_at || now,
          last_activity_at: now,
          last_heartbeat_at: now,
          updated_at: now,
        })
        .eq('id', team.id);

      await sb.from('team_presence').upsert({
        team_id: team.id,
        event_id: ev.id,
        session_id: sessionRow.id,
        is_online: true,
        active_route: '/',
        last_heartbeat_at: now,
        updated_at: now,
      });

      const signed = await signToken({
        kind: 'team',
        teamId: team.id,
        eventId: ev.id,
        sessionId: sessionRow.id,
      });

      await recordActivity(sb, ev.id, team.id, 'TEAM_LOGIN', `${team.name} connected via participant portal.`);
      await broadcastRealtime(sb, 'leaderboard:update', await buildLeaderboard(sb));

      return jsonResponse(req, 200, {
        token: signed,
        team: {
          id: team.id,
          teamCode: team.team_code,
          name: team.name,
          leaderEmail: team.leader_email,
          state: ev.status === 'RUNNING' && team.state === 'REGISTERED' ? 'UNLOCK_ACTIVE' : team.state,
          unlockSetNumber: team.unlock_set_number,
          round1Ready: Boolean(team.round1_ready),
        },
      });
    }

    // POST /admin — Staff Admin / Super Admin login
    if (req.method === 'POST' && path === '/admin') {
      const body = await req.json().catch(() => ({}));
      const code = String(body.accessCode ?? body.code ?? body.password ?? '').trim();
      const roleHint = String(body.role ?? '').trim().toUpperCase();
      if (!code) {
        return jsonResponse(req, 400, { error: 'Administrator passcode required.', code: 'INVALID_INPUT' });
      }

      const { data: staffRows } = await sb
        .from('staff_users')
        .select('*')
        .eq('event_id', ev.id)
        .in('role', ['SUPER_ADMIN', 'EVENT_ADMIN'])
        .eq('active', true)
        .is('deleted_at', null);

      let matched: any = null;
      for (const s of staffRows || []) {
        if (roleHint && s.role !== roleHint) continue;
        if (await verifySecret(code, s.password_hash)) {
          matched = s;
          break;
        }
      }

      // First-run bootstrap from secure Edge Secrets only when DB has no admins yet
      if (!matched && (!staffRows || staffRows.length === 0)) {
        const superSecret = Deno.env.get('FH_BOOTSTRAP_SUPER_ADMIN_CODE')?.trim();
        const adminSecret = Deno.env.get('FH_BOOTSTRAP_ADMIN_CODE')?.trim();
        if (superSecret && timingSafeEqualStr(code, superSecret)) {
          const { data: inserted } = await sb
            .from('staff_users')
            .insert({
              event_id: ev.id,
              username: 'super-admin',
              display_name: 'Super Admin',
              role: 'SUPER_ADMIN',
              password_hash: await hashSecret(superSecret),
              active: true,
            })
            .select('*')
            .single();
          matched = inserted;
        } else if (adminSecret && timingSafeEqualStr(code, adminSecret)) {
          const { data: inserted } = await sb
            .from('staff_users')
            .insert({
              event_id: ev.id,
              username: 'event-admin',
              display_name: 'Event Admin',
              role: 'EVENT_ADMIN',
              password_hash: await hashSecret(adminSecret),
              active: true,
            })
            .select('*')
            .single();
          matched = inserted;
        }
      }

      if (!matched) {
        return jsonResponse(req, 401, { error: 'Invalid administrator access code.', code: 'INVALID_CREDENTIALS' });
      }

      const token = await signToken({
        kind: 'staff',
        staffId: matched.id,
        eventId: ev.id,
        username: matched.username,
        displayName: matched.display_name,
        role: matched.role,
        assignedStationId: matched.assigned_station_id,
      });

      return jsonResponse(req, 200, {
        token,
        staff: {
          id: matched.id,
          username: matched.username,
          displayName: matched.display_name,
          role: matched.role,
          assignedStationId: matched.assigned_station_id,
        },
      });
    }

    // POST /volunteer — Station Volunteer Login
    if (req.method === 'POST' && path === '/volunteer') {
      const body = await req.json().catch(() => ({}));
      const code = String(body.code ?? body.accessCode ?? '').trim();
      if (!code) {
        return jsonResponse(req, 400, { error: 'Volunteer access code is required.', code: 'INVALID_INPUT' });
      }

      const { data: vols } = await sb
        .from('staff_users')
        .select('*')
        .eq('event_id', ev.id)
        .in('role', ['STATION_VOLUNTEER', 'EVENT_ADMIN', 'SUPER_ADMIN'])
        .eq('active', true)
        .is('deleted_at', null);

      let matched: any = null;
      for (const v of vols || []) {
        if (await verifySecret(code, v.password_hash)) {
          matched = v;
          break;
        }
      }

      if (!matched) {
        return jsonResponse(req, 401, { error: 'Invalid volunteer access code.', code: 'INVALID_CREDENTIALS' });
      }

      const token = await signToken({
        kind: 'staff',
        staffId: matched.id,
        eventId: ev.id,
        username: matched.username,
        displayName: matched.display_name,
        role: matched.role,
        assignedStationId: matched.assigned_station_id,
      });

      return jsonResponse(req, 200, {
        token,
        staff: {
          id: matched.id,
          username: matched.username,
          displayName: matched.display_name,
          role: matched.role,
          assignedStationId: matched.assigned_station_id,
        },
      });
    }

    // GET /me
    if (req.method === 'GET' && path === '/me') {
      const tok = extractFhToken(req);
      if (!tok) return jsonResponse(req, 401, { error: 'Not authenticated', code: 'UNAUTHORIZED' });
      const parsed = await verifyToken<TeamTokenPayload | StaffTokenPayload>(tok);
      if (!parsed) return jsonResponse(req, 401, { error: 'Invalid token', code: 'UNAUTHORIZED' });

      if (parsed.kind === 'team') {
        const teamCheck = await requireTeamAuth(req, sb);
        if (!teamCheck.ok) return jsonResponse(req, teamCheck.status, { error: teamCheck.error, code: teamCheck.code });
        return jsonResponse(req, 200, {
          kind: 'team',
          team: { id: teamCheck.team.id, name: teamCheck.team.name, teamCode: teamCheck.team.team_code },
        });
      }

      const staffCheck = await requireStaffAuth(req, sb);
      if (!staffCheck.ok) return jsonResponse(req, staffCheck.status, { error: staffCheck.error, code: staffCheck.code });
      return jsonResponse(req, 200, {
        kind: 'staff',
        staff: {
          id: staffCheck.staff.id,
          username: staffCheck.staff.username,
          displayName: staffCheck.staff.display_name,
          role: staffCheck.staff.role,
          assignedStationId: staffCheck.staff.assigned_station_id,
        },
      });
    }

    // POST /logout
    if (req.method === 'POST' && path === '/logout') {
      const tok = extractFhToken(req);
      if (tok) {
        const parsed = await verifyToken<TeamTokenPayload | StaffTokenPayload>(tok);
        if (parsed?.kind === 'team') {
          await sb.from('team_sessions').update({ revoked: true }).eq('id', parsed.sessionId);
          await sb.from('team_presence').update({ is_online: false, updated_at: new Date().toISOString() }).eq('team_id', parsed.teamId);
        }
      }
      return jsonResponse(req, 200, { ok: true });
    }

    // POST /team/heartbeat
    if (req.method === 'POST' && path === '/team/heartbeat') {
      const check = await requireTeamAuth(req, sb);
      if (!check.ok) return jsonResponse(req, check.status, { error: check.error, code: check.code });
      const now = new Date().toISOString();
      await Promise.all([
        sb.from('team_sessions').update({ last_seen_at: now }).eq('id', check.auth.sessionId),
        sb.from('teams').update({ last_heartbeat_at: now, last_activity_at: now }).eq('id', check.team.id),
        sb.from('team_presence').upsert({
          team_id: check.team.id,
          event_id: ev.id,
          session_id: check.auth.sessionId,
          is_online: true,
          last_heartbeat_at: now,
          updated_at: now,
        }),
      ]);
      return jsonResponse(req, 200, { ok: true, serverTime: now });
    }

    return jsonResponse(req, 404, { error: `Unknown auth route: ${path}`, code: 'NOT_FOUND' });
  } catch (err) {
    return jsonResponse(req, 500, { error: (err as Error).message || 'Internal auth error', code: 'INTERNAL_ERROR' });
  }
});
