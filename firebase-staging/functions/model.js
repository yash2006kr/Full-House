import { randomInt } from 'node:crypto';

export function requireState(ok, message) {
  if (!ok) throw new Error(message);
}

export const brand = {
  name: 'FULL HOUSE',
  tagline: 'FILL EVERY BOX TO CLAIM THE HOUSE!',
  supportingTagline: 'THREE ROUNDS. ONE MYSTERY POSTER.',
  subtitle: 'Christmas Fest 2026',
  venue: 'Seminar Hall A-001',
  schedule: '10 December 2026 | 10:00 AM – 01:00 PM IST',
  institution: 'DON BOSCO INSTITUTE OF TECHNOLOGY',
  department: 'DEPARTMENT OF COMPUTER SCIENCE & ENGINEERING',
  host: 'AWS STUDENT BUILDERS GROUP',
};

export function blankTeam(runId, { id, name, set }) {
  return {
    schema: 2,
    runId,
    id,
    name,
    set,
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

export function currentTasks(team, run, bank) {
  const tasks = bank.tasks;
  if (team.stage === 'SEQUENTIAL') {
    const seq = tasks.slice(0, 10);
    const next = seq.find((t) => !team.completed.includes(t.id));
    return next ? [next] : [];
  }
  if (team.stage === 'OPEN') {
    return tasks.filter((t) => !team.completed.includes(t.id));
  }
  return [];
}

export function finishTask(team, run, task, now, poster) {
  requireState(!team.completed.includes(task.id), 'Already complete');
  requireState(
    team.completed.length !== 24 || run.cp2Started !== null,
    'Host must start Checkpoint 2 before final completion'
  );
  team.completed.push(task.id);
  team.taskCompletedAt = { ...(team.taskCompletedAt || {}), [task.id]: now };
  team.score += run.policy.taskPoints;
  const fragment = poster?.tiles?.find((t) => t.task === task.id);
  if (fragment && !team.fragments.includes(fragment.id)) {
    team.fragments.push(fragment.id);
  }
  if (team.completed.length === 10) {
    team.cp1At = now;
    team.cp1Elapsed = elapsed(run, now);
    team.stage = 'CP1_WAIT';
  }
  if (team.completed.length === 25) {
    const sealed = poster?.tiles?.find((t) => !t.task);
    if (sealed && !team.fragments.includes(sealed.id)) {
      team.fragments.push(sealed.id);
    }
    team.cp2At = now;
    team.cp2Elapsed = Math.max(0, elapsed(run, now) - (run.cp2Started ?? 0));
    team.stage = 'CHECKPOINT_2_COMPLETE';
  }
}

export function ranking(teams, number, policy) {
  const field = number === 1 ? 'cp1Elapsed' : 'cp2Elapsed';
  const rows = teams
    .filter((t) => t.stage !== 'ELIMINATED')
    .sort((a, b) => (a[field] ?? Infinity) - (b[field] ?? Infinity) || a.id.localeCompare(b.id));
  const rawElim = number === 1 ? policy.cp1ElimCount : policy.cp2ElimCount;
  const elimCount = Number.isInteger(rawElim) && rawElim >= 0 ? rawElim : 5;
  const split = rows.length - elimCount;
  const pending = rows.some((t) => t[field] === null);
  const tie = split > 0 && split < rows.length && rows[split - 1][field] === rows[split][field];
  const blocked =
    split < 1 ||
    (pending && policy.incomplete !== 'rank-last') ||
    (tie && policy.tie !== 'team-id') ||
    rows.slice(0, split).some((t) => t[field] === null);
  return {
    rows: rows.map((t, i) => ({
      id: t.id,
      name: t.name,
      at: number === 1 ? t.cp1At : t.cp2At,
      elapsed: t[field],
      count: t.completed?.length ?? 0,
      qualified: i < split,
    })),
    blocked,
    pendingCount: rows.filter((t) => t[field] === null).length,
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
      sequentialOrder: idx < 10 ? idx + 1 : null,
      validationType: task.station ? 'PHYSICAL' : 'TEXT',
      status: isCompleted ? 'COMPLETED' : isAvailable ? 'AVAILABLE' : 'LOCKED',
      title: canView ? task.title || task.id : idx < 10 ? `Tech #${idx + 1}` : task.id,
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
  const q = set[team.solved.length];
  const round1Dossiers = set.map((item, idx) => {
    const isSolved = idx < team.solved.length;
    const isCurrent = idx === team.solved.length;
    const unlocked = isSolved || isCurrent;
    return {
      id: item.id,
      order: idx + 1,
      unlocked,
      isCurrent,
      solved: isSolved,
      char: isSolved ? team.solved[idx] : null,
      prompt: unlocked ? item.prompt : null,
    };
  });
  return {
    ...team,
    posterVersion: run.posterVersion ?? null,
    question: team.stage === 'UNLOCK' && q ? { id: q.id, prompt: q.prompt, order: team.solved.length + 1 } : null,
    round1Dossiers,
    tasks: currentTasks(team, run, bank).map(publicTask),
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
