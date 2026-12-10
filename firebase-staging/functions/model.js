import { randomInt } from 'node:crypto';

export function requireState(ok, message) {
  if (!ok) throw new Error(message);
}

export const brand = {
  name: 'FULL HOUSE',
  tagline: 'FILL EVERY BOX TO CLAIM THE HOUSE!',
  supportingTagline: 'THREE ROUNDS. ONE MYSTERY POSTER.',
  subtitle: 'Carnival 2026',
  venue: 'Seminar Hall A-001',
  schedule: '10 December 2026 | 10:00 AM – 01:00 PM IST',
  institution: 'DON BOSCO INSTITUTE OF TECHNOLOGY',
  department: 'DEPARTMENT OF COMPUTER SCIENCE & ENGINEERING',
  host: 'AWS STUDENT BUILDERS GROUP',
};

export const STATIONS = [
  { id: 'Library', label: 'Library', tasks: ['F01', 'F02'] },
  { id: 'Sports', label: 'Sports', tasks: ['F03', 'F04'] },
  { id: 'A001', label: 'A001', tasks: ['F05'] },
  { id: 'SH1', label: 'SH1', tasks: ['F06', 'F12'] },
  { id: 'A004', label: 'A004', tasks: ['F08', 'F09', 'F10'] },
  { id: 'Cafeteria', label: 'Cafeteria', tasks: ['F11', 'F07'] },
];

export const DEFAULT_STATION_ORDER = STATIONS.map((s) => s.id);

export function generateBalancedStationRoutes(count) {
  const base = [...DEFAULT_STATION_ORDER];
  // Shuffle base once per run so consecutive runs have fresh route permutations
  for (let i = base.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [base[i], base[j]] = [base[j], base[i]];
  }
  const routes = [];
  for (let idx = 0; idx < count; idx++) {
    const shift = idx % base.length;
    const rotated = [...base.slice(shift), ...base.slice(0, shift)];
    if (Math.floor(idx / base.length) % 2 === 1) {
      // Alternate mirror on odd cycles for even stronger load balancing
      routes.push([...rotated].reverse());
    } else {
      routes.push(rotated);
    }
  }
  return routes;
}

export function blankTeam(runId, { id, name, set, stationOrder }) {
  return {
    schema: 2,
    runId,
    id,
    name,
    set,
    stationOrder: Array.isArray(stationOrder) && stationOrder.length === 6 ? stationOrder : [...DEFAULT_STATION_ORDER],
    stage: 'UNLOCK',
    ready: false,
    solved: [],
    completed: [],
    taskCompletedAt: {},
    fragments: [],
    board: [],
    boardRevision: 0,
    score: 0,
    warnings: 0,
    retries: 0,
    attempts: 0,
    cp1At: null,
    cp1Elapsed: null,
    cp2At: null,
    cp2Elapsed: null,
    finishedAt: null,
    place: null,
    eliminationReason: null,
    lastActivity: null,
  };
}

export function elapsed(run, now) {
  if (!run.startedAt) return 0;
  return Math.max(
    0,
    now - run.startedAt - (run.pausedMs || 0) - (run.pausedAt === null ? 0 : now - run.pausedAt)
  );
}

export function activeStationInfo(team, bank) {
  const order = Array.isArray(team.stationOrder) && team.stationOrder.length > 0 ? team.stationOrder : DEFAULT_STATION_ORDER;
  const completed = new Set(team.completed || []);
  for (const stationId of order) {
    const blockTasks = bank.tasks
      .filter((t) => t.station === stationId)
      .sort((a, b) => (a.stationOrder || 0) - (b.stationOrder || 0) || a.id.localeCompare(b.id));
    const nextInBlock = blockTasks.find((t) => !completed.has(t.id));
    if (nextInBlock) {
      return { stationId, nextTaskId: nextInBlock.id, blockTasks };
    }
  }
  return { stationId: null, nextTaskId: null, blockTasks: [] };
}

export function currentTasks(team, run, bank) {
  const tasks = bank.tasks;
  if (team.stage === 'SEQUENTIAL') {
    const seq = tasks.slice(0, 13);
    const next = seq.find((t) => !team.completed.includes(t.id));
    return next ? [next] : [];
  }
  if (team.stage === 'OPEN') {
    const completed = new Set(team.completed || []);
    return tasks.filter((t) => !completed.has(t.id));
  }
  return [];
}

export function finishTask(team, run, task, now, poster) {
  requireState(!team.completed.includes(task.id), 'Already complete');
  team.completed.push(task.id);
  team.taskCompletedAt = { ...(team.taskCompletedAt || {}), [task.id]: now };
  team.score += run.policy.taskPoints;
  const fragment = poster?.tiles?.find((t) => t.task === task.id);
  if (fragment && !team.fragments.includes(fragment.id)) {
    team.fragments.push(fragment.id);
  }
  if (team.completed.length === 13) {
    team.cp1At = now;
    team.cp1Elapsed = elapsed(run, now);
    team.stage = run.cp1 ? 'OPEN' : 'CP1_WAIT';
  }
  if (team.completed.length === 25) {
    const sealed = poster?.tiles?.find((t) => !t.task);
    if (sealed && !team.fragments.includes(sealed.id)) {
      team.fragments.push(sealed.id);
    }
    team.cp2At = now;
    team.cp2Elapsed =
      run.cp2Started !== null && run.cp2Started !== undefined
        ? Math.max(0, elapsed(run, now) - run.cp2Started)
        : elapsed(run, now);
    team.stage = run.cp2 ? 'REVEAL' : 'CHECKPOINT_2_COMPLETE';
  }
}

export function ranking(teams, number, policy, override = {}) {
  const field = number === 1 ? 'cp1Elapsed' : 'cp2Elapsed';
  const rows = teams
    .filter((t) => t.stage !== 'ELIMINATED')
    .sort((a, b) => {
      const aEl = a[field];
      const bEl = b[field];
      const aDone = aEl !== null && aEl !== undefined;
      const bDone = bEl !== null && bEl !== undefined;
      if (aDone && !bDone) return -1;
      if (!aDone && bDone) return 1;
      if (aDone && bDone && aEl !== bEl) return aEl - bEl;

      const bCount = Array.isArray(b.completed) ? b.completed.length : (b.count ?? 0);
      const aCount = Array.isArray(a.completed) ? a.completed.length : (a.count ?? 0);
      if (bCount !== aCount) return bCount - aCount;

      const bScore = b.score ?? 0;
      const aScore = a.score ?? 0;
      if (bScore !== aScore) return bScore - aScore;

      const bSolved = Array.isArray(b.solved) ? b.solved.length : (b.solvedCount ?? 0);
      const aSolved = Array.isArray(a.solved) ? a.solved.length : (a.solvedCount ?? 0);
      if (bSolved !== aSolved) return bSolved - aSolved;

      const aAct = a.lastActivity ?? Infinity;
      const bAct = b.lastActivity ?? Infinity;
      if (aAct !== bAct) return aAct - bAct;

      return String(a.name || a.id).localeCompare(String(b.name || b.id));
    });
  const rawElim =
    Number.isInteger(override?.elimCount) && override.elimCount >= 0
      ? override.elimCount
      : number === 1
        ? policy.cp1ElimCount
        : policy.cp2ElimCount;
  const elimCount = Number.isInteger(rawElim) && rawElim >= 0 ? rawElim : 5;
  const incompleteRule = ['hold', 'rank-last'].includes(override?.incomplete) ? override.incomplete : policy.incomplete;
  const tieRule = ['hold', 'team-id'].includes(override?.tie) ? override.tie : policy.tie;
  const split = rows.length - elimCount;
  const pending = rows.some((t) => t[field] === null || t[field] === undefined);
  const left = split > 0 ? rows[split - 1] : null;
  const right = split > 0 && split < rows.length ? rows[split] : null;
  const tie = Boolean(
    left &&
      right &&
      (left[field] ?? null) === (right[field] ?? null) &&
      (Array.isArray(left.completed) ? left.completed.length : (left.count ?? 0)) ===
        (Array.isArray(right.completed) ? right.completed.length : (right.count ?? 0)) &&
      (left.score ?? 0) === (right.score ?? 0) &&
      (Array.isArray(left.solved) ? left.solved.length : (left.solvedCount ?? 0)) ===
        (Array.isArray(right.solved) ? right.solved.length : (right.solvedCount ?? 0))
  );
  const blocked =
    split < 1 ||
    (pending && incompleteRule !== 'rank-last') ||
    (tie && tieRule !== 'team-id') ||
    (!override?.allowPartialAdvance && rows.slice(0, split).some((t) => t[field] === null || t[field] === undefined));
  return {
    rows: rows.map((t, i) => ({
      rank: i + 1,
      id: t.id,
      name: t.name,
      at: number === 1 ? t.cp1At : t.cp2At,
      elapsed: t[field],
      count: t.completed?.length ?? 0,
      score: t.score ?? 0,
      solvedCount: t.solved?.length ?? 0,
      qualified: i < split,
    })),
    blocked,
    pendingCount: rows.filter((t) => t[field] === null || t[field] === undefined).length,
    tieDetected: tie,
    elimCount,
  };
}

export function shuffled(ids) {
  const out = [...ids];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  if (out.length > 1 && out.every((v, i) => v === ids[i])) {
    [out[0], out[1]] = [out[1], out[0]];
  }
  return out;
}

export function standings(team) {
  const {
    id,
    name,
    set,
    stage,
    ready,
    score,
    warnings,
    retries,
    place,
    cp1At,
    cp1Elapsed,
    cp2At,
    cp2Elapsed,
    finishedAt,
    lastActivity,
  } = team;
  return {
    id,
    name,
    set,
    stationOrder: Array.isArray(team.stationOrder) ? team.stationOrder : DEFAULT_STATION_ORDER,
    stage,
    ready: Boolean(ready),
    score,
    warnings: warnings || 0,
    retries: retries || 0,
    place,
    cp1At,
    cp1Elapsed,
    cp2At,
    cp2Elapsed,
    finishedAt,
    lastActivity,
    count: team.completed.length,
    fragmentsCount: team.fragments.length,
    solvedCount: team.solved.length,
  };
}

export function publicTask(task) {
  const { id, title, prompt, code, station, multiline } = task;
  return {
    id,
    title: title || id,
    prompt,
    code: code || '',
    station: station || null,
    multiline: Boolean(multiline),
  };
}

export function buildAll25Grid(team, run, bank) {
  const availableSet = new Set(currentTasks(team, run, bank).map((t) => t.id));
  const completedSet = new Set(team.completed || []);
  return bank.tasks.map((task, idx) => {
    const isCompleted = completedSet.has(task.id);
    const isAvailable = !isCompleted && availableSet.has(task.id);
    const canView = isCompleted || isAvailable;
    return {
      id: task.id,
      index: idx,
      category: task.id.startsWith('T') ? 'TECHNICAL' : 'FUN',
      sequentialOrder: idx < 13 ? idx + 1 : null,
      validationType: task.station ? 'PHYSICAL' : 'TEXT',
      status: isCompleted ? 'COMPLETED' : isAvailable ? 'AVAILABLE' : 'LOCKED',
      title: canView ? task.title || task.id : idx < 13 ? `Tech #${idx + 1}` : task.id,
      prompt: canView ? task.prompt : null,
      code: canView ? task.code || '' : '',
      station: canView ? task.station || null : null,
      multiline: Boolean(task.multiline),
      completedAt: team.taskCompletedAt?.[task.id] || null,
    };
  });
}

export function workspace(team, run, bank) {
  const set = bank.sets[team.set] || [];
  const isPrepared = run.status === 'PREPARED';
  const q = set[team.solved.length];
  const round1Dossiers = set.map((item, idx) => {
    const isSolved = !isPrepared && idx < team.solved.length;
    const isCurrent = !isPrepared && idx === team.solved.length;
    const unlocked = isSolved || isCurrent;
    return {
      id: item.id,
      order: idx + 1,
      unlocked,
      isCurrent,
      solved: isSolved,
      char: isSolved ? team.solved[idx] : null,
      prompt: unlocked ? item.prompt : null,
      hint: unlocked ? (item.hint || '') : null,
    };
  });
  const activeStation = activeStationInfo(team, bank);
  return {
    ...team,
    posterVersion: run.posterVersion ?? null,
    stationOrder: Array.isArray(team.stationOrder) ? team.stationOrder : DEFAULT_STATION_ORDER,
    activeStation: activeStation.stationId,
    question:
      !isPrepared && team.stage === 'UNLOCK' && q
        ? { id: q.id, prompt: q.prompt, hint: q.hint || '', order: team.solved.length + 1 }
        : null,
    round1Dossiers,
    tasks: isPrepared ? [] : currentTasks(team, run, bank).map(publicTask),
    grid: buildAll25Grid(team, run, bank),
  };
}

export function leaseAvailable(lease, uid, sessionHash, now) {
  if (!lease || lease.until <= now) return true;
  if (lease.uid !== uid) return false;
  if (!lease.sessionHash) return true;
  return Boolean(sessionHash && lease.sessionHash === sessionHash);
}

export function checkBoard(board, ids) {
  return (
    Array.isArray(board) &&
    board.length === 16 &&
    new Set(board).size === 16 &&
    board.every((id) => ids.includes(id))
  );
}
