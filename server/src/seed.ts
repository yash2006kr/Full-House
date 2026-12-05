import { db } from './db.js';
import { config } from './config.js';
import { hashSecret, randomId } from './security.js';
import { generateDefaultPosterBuffer, splitPosterIntoFragments } from './poster.js';

export async function seedInitialEventIfEmpty(): Promise<string> {
  const existing = db.prepare('SELECT id FROM events LIMIT 1').get() as { id: string } | undefined;
  if (existing) {
    return existing.id;
  }

  const now = new Date().toISOString();
  const eventId = randomId('evt_');

  db.prepare(`
    INSERT INTO events (id, slug, name, status, checkpoint_status, config_frozen, tx_counter, created_at, updated_at)
    VALUES (?, ?, ?, 'READY', 'OPEN', 0, 0, ?, ?)
  `).run(eventId, 'full-house-2026', 'FULL HOUSE // THE LAST BYTE', now, now);

  const branding = {
    title: 'THE LAST BYTE',
    subtitle: 'The Missing Piece — Full House Competition',
    department: 'Department of Computer Science & Engineering, DBIT',
    association: 'In Association with AWS Academy',
    eventDate: '2026-10-01',
    coordinator: 'Mrs. Champa C H',
    incidentBriefing:
      'Project X, a high-value prototype, vanished from the innovation lab just hours before demonstration. Navigate the digital case file, conquer sequential and physical challenges, collect hidden schematic fragments, and reconstruct the missing prototype before rival units call BINGO!',
    rulesSummary: [
      'Round 1 (The Unlock): Solve 5 investigative dossiers to assemble your 5-character team unlock code.',
      'Round 2 (Bingo Mayhem): 5×5 grid with 13 technical and 12 physical tasks. First 10 technical tasks unlock sequentially.',
      'Checkpoint: After T10, rankings freeze at the checkpoint deadline. Bottom 5 teams are eliminated per configured policy.',
      'All 25 tasks are mandatory for Round 3. Row/column/diagonal lines do NOT win the game.',
      'Round 3 (Reveal): Reconstruct all 16 poster fragments in the 4×4 board. First server-validated BINGO wins!'
    ],
    timezone: 'Asia/Kolkata',
  };

  const timers = {
    totalDurationMinutes: 60,
    checkpointDeadlineMinutes: 30,
    round1LabelDurationMin: 15,
    round2LabelDurationMin: 30,
    round3LabelDurationMin: 15,
    scheduledStartAt: null as string | null,
  };

  const gameplay = {
    eliminationCount: 5,
    minTeamsForDefaultElimination: 6,
    allowEliminationOverride: false,
    allowFragmentRotation: false,
    allowPuzzleHints: false,
    stopSubmissionsAfterWinner: true,
    sequentialTechnicalCount: 10,
    sameFragmentMappingAllTeams: true,
  };

  const feedback = {
    enabled: true,
    mandatory: false,
    title: 'Checkpoint 1 — Field Operations Feedback',
    questions: [
      { id: 'difficulty', label: 'How challenging were the first 10 technical tasks?', type: 'rating', required: true },
      { id: 'clarity', label: 'Were the puzzle prompts and rules clear?', type: 'rating', required: true },
      { id: 'notes', label: 'Any operational issues or remarks for organizers?', type: 'text', required: false },
    ],
  };

  const scoringRules = {
    unlockQuestionPoints: 10,
    unlockCompleteBonus: 25,
    technicalTaskPoints: 20,
    funTaskPoints: 15,
    checkpointFinishBonus: 50,
    round2CompleteBonus: 75,
    winnerBonus: 200,
    timeBonusEnabled: false,
    timeBonusMaxPoints: 50,
  };

  const techWarzConfig = {
    topQualifiersCount: 6,
    stages: [
      { key: 'SPEED_KILL', name: 'SPEED KILL', durationMin: 10, maxScore: 100, description: 'Rapid-fire technical, algorithmic, and logic sprint.' },
      { key: 'DEBUG_OR_DIE', name: 'DEBUG OR DIE', durationMin: 10, maxScore: 100, description: 'Analyze corrupted security logs and repair broken snippets.' },
      { key: 'REVEAL_DEFENSE', name: 'REVEAL DEFENSE', durationMin: 20, maxScore: 100, description: 'Present and defend the reconstructed Project X schematic.' },
      { key: 'JUDGES', name: 'JUDGES EVALUATION', durationMin: 5, maxScore: 100, description: 'Final panel scoring and tie-resolution.' },
    ],
  };

  db.prepare(`
    INSERT INTO event_settings (
      event_id, branding_json, timers_json, gameplay_json, feedback_json,
      scoring_mode, scoring_rules_json, tech_warz_enabled, tech_warz_config_json,
      leaderboard_visible, updated_at
    ) VALUES (?, ?, ?, ?, ?, 'OFFICIAL_SRS', ?, 0, ?, 1, ?)
  `).run(
    eventId,
    JSON.stringify(branding),
    JSON.stringify(timers),
    JSON.stringify(gameplay),
    JSON.stringify(feedback),
    JSON.stringify(scoringRules),
    JSON.stringify(techWarzConfig),
    now
  );

  // Seed Stations (from PDF page 4-5 notes, fully editable)
  const stationDefs = [
    { code: 'SH001', name: 'SH001 Tech Arena', location_label: 'SH001', description: 'Primary technical verification & online lab hall' },
    { code: 'A004', name: 'Station A004', location_label: 'Room A004', description: 'Physical challenge zone A004 (2 activities)' },
    { code: 'SH-PHOTO', name: 'SH Photobooth & Memory', location_label: 'Seminar Hall', description: 'Photobooth and memory card station' },
    { code: 'LIBRARY', name: 'Library Checkpoint', location_label: 'Central Library', description: 'Quiet deduction & word challenges' },
    { code: 'SPORTS', name: 'Sports Zone', location_label: 'Sports Ground / Court', description: 'Dexterity and bottle-flip station' },
    { code: 'CAFETERIA', name: 'Cafeteria Hub', location_label: 'Campus Cafeteria', description: 'Pitch, emoji, and rapid team games' },
  ];

  const stationIdByCode = new Map<string, string>();
  for (const st of stationDefs) {
    const id = randomId('stn_');
    stationIdByCode.set(st.code, id);
    db.prepare(`
      INSERT INTO stations (id, event_id, code, name, location_label, description)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, eventId, st.code, st.name, st.location_label, st.description);
  }

  // Seed Staff Users (Super Admin, Event Admin, Station Volunteers)
  const staffDefs = [
    { username: config.defaultSuperAdminUser, displayName: 'Chief Organizer (Super Admin)', role: 'SUPER_ADMIN', pass: config.defaultSuperAdminPass, stationCode: null },
    { username: config.defaultEventAdminUser, displayName: 'Event Controller (Admin)', role: 'EVENT_ADMIN', pass: config.defaultEventAdminPass, stationCode: null },
    { username: 'vol_a004', displayName: 'Volunteer — A004', role: 'STATION_VOLUNTEER', pass: config.defaultVolunteerPass, stationCode: 'A004' },
    { username: 'vol_sh', displayName: 'Volunteer — SH Photobooth', role: 'STATION_VOLUNTEER', pass: config.defaultVolunteerPass, stationCode: 'SH-PHOTO' },
    { username: 'vol_library', displayName: 'Volunteer — Library', role: 'STATION_VOLUNTEER', pass: config.defaultVolunteerPass, stationCode: 'LIBRARY' },
    { username: 'vol_sports', displayName: 'Volunteer — Sports', role: 'STATION_VOLUNTEER', pass: config.defaultVolunteerPass, stationCode: 'SPORTS' },
    { username: 'vol_cafeteria', displayName: 'Volunteer — Cafeteria', role: 'STATION_VOLUNTEER', pass: config.defaultVolunteerPass, stationCode: 'CAFETERIA' },
  ];

  for (const s of staffDefs) {
    db.prepare(`
      INSERT INTO staff_users (id, event_id, username, display_name, role, password_hash, assigned_station_id, active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
    `).run(
      randomId('usr_'),
      eventId,
      s.username,
      s.displayName,
      s.role,
      hashSecret(s.pass),
      s.stationCode ? stationIdByCode.get(s.stationCode) || null : null,
      now
    );
  }

  // Seed Round 1 Unlock Questions (5 dossiers producing 5-char code: "B7X4K")
  const unlockDefs = [
    {
      order: 1,
      dossierTag: 'DOSSIER #01 // CIPHER',
      title: 'Decode an Encrypted Message',
      prompt: 'An intercepted lab hex packet reads: 42 59 54 45. Convert the ASCII hex sequence into a 4-letter word to reveal key segment #1.',
      acceptedAnswers: ['BYTE'],
      codeCharacter: 'B',
    },
    {
      order: 2,
      dossierTag: 'DOSSIER #02 // SECURITY LOG',
      title: 'Analyze a Security Log',
      prompt: 'Lab terminal logs show failed SSH attempts at 02:14, 02:19, and a successful root breach 5 minutes after 02:19. How many total minutes elapsed from the first attempt (02:14) to the breach?',
      acceptedAnswers: ['10', '10 minutes', 'ten'],
      codeCharacter: '7',
    },
    {
      order: 3,
      dossierTag: 'DOSSIER #03 // WITNESS STATEMENTS',
      title: 'Compare Witness Statements',
      prompt: 'Witness A says the server room light was OFF at 02:20. Witness B says they printed schematic logs inside the dark server room at 02:20. Witness C says the main breaker tripped at 02:15 cutting all printer power. Which witness statement is impossible (A, B, or C)?',
      acceptedAnswers: ['B', 'WITNESS B'],
      codeCharacter: 'X',
    },
    {
      order: 4,
      dossierTag: 'DOSSIER #04 // LOGIC DEDUCTION',
      title: 'Solve a Logic Puzzle',
      prompt: 'Four lockers (1, 2, 3, 4) hold hardware keys. Locker 1 is empty. The cipher key is in an even-numbered locker greater than 2. Which locker number contains the key?',
      acceptedAnswers: ['4', 'LOCKER 4', 'FOUR'],
      codeCharacter: '4',
    },
    {
      order: 5,
      dossierTag: 'DOSSIER #05 // MASTER KEY',
      title: 'Find the Hidden Password',
      prompt: 'In the innovation lab schematic, the protocol prefix is the 3-letter cloud provider partnered with DBIT CSE for this mission. Enter the 3-letter abbreviation.',
      acceptedAnswers: ['AWS'],
      codeCharacter: 'K',
    },
  ];

  for (const q of unlockDefs) {
    db.prepare(`
      INSERT INTO unlock_questions (
        id, event_id, question_order, title, dossier_tag, prompt,
        accepted_answers_json, normalization_json, code_character, max_retries
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 15)
    `).run(
      randomId('uq_'),
      eventId,
      q.order,
      q.title,
      q.dossierTag,
      q.prompt,
      JSON.stringify(q.acceptedAnswers),
      JSON.stringify({ trim: true, caseInsensitive: true }),
      q.codeCharacter
    );
  }

  // Seed 25 Tasks from PDF pages 4-6 (Exact 5x5 cell layout from PDF page 6)
  // Row 0: T01(0), F01(1), T02(2), F02(3), T03(4)
  // Row 1: F03(5), T04(6), F04(7), T05(8), F05(9)
  // Row 2: T06(10), F06(11), T07(12), F07(13), T08(14)
  // Row 3: F08(15), T09(16), F09(17), T10(18), F10(19)
  // Row 4: T11(20), F11(21), T12(22), F12(23), T13(24)
  const taskDefs = [
    // Technical Tasks T01 - T13
    {
      code: 'T01', category: 'TECHNICAL', title: 'Predict Output 1 (Word Output)', cellIndex: 0, seq: 1,
      validationType: 'TEXT',
      prompt: 'Inspect the Python snippet and enter the exact single-word output printed to stdout.',
      codeSnippet: 's = "FULLHOUSE"\nprint(s[4:9])',
      acceptedAnswers: ['HOUSE'],
      stationCode: 'SH001',
    },
    {
      code: 'T02', category: 'TECHNICAL', title: 'Decode Encrypted Message', cellIndex: 2, seq: 2,
      validationType: 'TEXT',
      prompt: 'Decode the Caesar cipher (shift +3 forward was used to encode it; shift back 3 to decode): "KHOOR"',
      codeSnippet: null,
      acceptedAnswers: ['HELLO'],
      stationCode: 'SH001',
    },
    {
      code: 'T03', category: 'TECHNICAL', title: 'Solve Math Equation', cellIndex: 4, seq: 3,
      validationType: 'NUMERIC',
      prompt: 'Solve for x: 3x + 7 = 28',
      codeSnippet: null,
      acceptedAnswers: ['7'],
      stationCode: 'SH001',
    },
    {
      code: 'T04', category: 'TECHNICAL', title: 'Get Output 2 (PEMDAS)', cellIndex: 6, seq: 4,
      validationType: 'NUMERIC',
      prompt: 'Evaluate the arithmetic expression strictly using PEMDAS / BODMAS order of operations:',
      codeSnippet: '8 + 12 / 4 * (3 + 2) - 5',
      acceptedAnswers: ['18'],
      stationCode: 'SH001',
    },
    {
      code: 'T05', category: 'TECHNICAL', title: 'Aptitude Question 1', cellIndex: 8, seq: 5,
      validationType: 'NUMERIC',
      prompt: 'Find the next number in the sequence: 2, 6, 12, 20, 30, ?',
      codeSnippet: null,
      acceptedAnswers: ['42'],
      stationCode: 'SH001',
    },
    {
      code: 'T06', category: 'TECHNICAL', title: 'Aptitude Question 2', cellIndex: 10, seq: 6,
      validationType: 'MCQ',
      prompt: 'A server processes 120 requests every 3 minutes. At this constant rate, how many requests does it process in 7.5 minutes?',
      codeSnippet: null,
      options: ['240', '280', '300', '320'],
      acceptedAnswers: ['300'],
      stationCode: 'SH001',
    },
    {
      code: 'T07', category: 'TECHNICAL', title: 'Unscramble the Word', cellIndex: 12, seq: 7,
      validationType: 'TEXT',
      prompt: 'Unscramble the letters to identify a core computer science concept: "M R A O G L I T H"',
      codeSnippet: null,
      acceptedAnswers: ['ALGORITHM'],
      stationCode: 'SH001',
    },
    {
      code: 'T08', category: 'TECHNICAL', title: 'Binary Code', cellIndex: 14, seq: 8,
      validationType: 'TEXT',
      prompt: 'Decode the 8-bit ASCII binary sequence into English text:',
      codeSnippet: '01001000 01001001',
      acceptedAnswers: ['HI'],
      stationCode: 'SH001',
    },
    {
      code: 'T09', category: 'TECHNICAL', title: 'Guess Component / Logo', cellIndex: 16, seq: 9,
      validationType: 'TEXT',
      prompt: 'Identify the fundamental non-volatile firmware interface initialized on PC boot before the OS kernel loads (4-letter acronym, successor to legacy BIOS).',
      codeSnippet: '[ COMPONENT TAG: SYSTEM FIRMWARE // 4 LETTERS ]',
      acceptedAnswers: ['UEFI'],
      stationCode: 'SH001',
    },
    {
      code: 'T10', category: 'TECHNICAL', title: 'Guess Full Form', cellIndex: 18, seq: 10,
      validationType: 'TEXT',
      prompt: 'What is the full expansion of the networking acronym "HTTP"?',
      codeSnippet: null,
      acceptedAnswers: ['HYPERTEXT TRANSFER PROTOCOL', 'HYPER TEXT TRANSFER PROTOCOL'],
      stationCode: 'SH001',
    },
    {
      code: 'T11', category: 'TECHNICAL', title: 'Predict the Output', cellIndex: 20, seq: null,
      validationType: 'NUMERIC',
      prompt: 'Predict the integer printed by this Python loop:',
      codeSnippet: 'total = 0\nfor i in range(1, 5):\n    total += i * 2\nprint(total)',
      acceptedAnswers: ['20'],
      stationCode: 'SH001',
    },
    {
      code: 'T12', category: 'TECHNICAL', title: 'Solve Algebraic Expression', cellIndex: 22, seq: null,
      validationType: 'NUMERIC',
      prompt: 'If a = 4 and b = 3, compute the value of: 2a^2 - 3ab + b^2',
      codeSnippet: null,
      acceptedAnswers: ['5'],
      stationCode: 'SH001',
    },
    {
      code: 'T13', category: 'TECHNICAL', title: 'Aptitude Question 3', cellIndex: 24, seq: null,
      validationType: 'NUMERIC',
      prompt: 'A data transfer completes 40% in 12 seconds. How many total seconds does the entire 100% transfer take at constant speed?',
      codeSnippet: null,
      acceptedAnswers: ['30'],
      stationCode: 'SH001',
    },

    // Fun / Physical Tasks F01 - F12 (Require Station Volunteer verification)
    {
      code: 'F01', category: 'FUN', title: 'Rock Paper Scissors', cellIndex: 1, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Report to Station A004 and defeat the station volunteer in Rock Paper Scissors (best of 3). Volunteer will verify completion on your team profile.',
      acceptedAnswers: [],
      stationCode: 'A004',
    },
    {
      code: 'F02', category: 'FUN', title: 'Higher or Lower', cellIndex: 3, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Report to Station A004 and complete the Higher or Lower card prediction streak with the volunteer.',
      acceptedAnswers: [],
      stationCode: 'A004',
    },
    {
      code: 'F03', category: 'FUN', title: 'Timer', cellIndex: 5, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Report to Sports Zone and hit the target timing mark cleanly as instructed by the volunteer.',
      acceptedAnswers: [],
      stationCode: 'SPORTS',
    },
    {
      code: 'F04', category: 'FUN', title: 'Photobooth / Memory Cards', cellIndex: 7, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Visit the SH Photobooth station and complete the memory card / team pose challenge with the volunteer.',
      acceptedAnswers: [],
      stationCode: 'SH-PHOTO',
    },
    {
      code: 'F05', category: 'FUN', title: 'Decode the Emoji', cellIndex: 9, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Visit Cafeteria Hub and correctly decode the volunteer’s emoji sequence puzzle.',
      acceptedAnswers: [],
      stationCode: 'CAFETERIA',
    },
    {
      code: 'F06', category: 'FUN', title: 'Bottle Flip', cellIndex: 11, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Report to Sports Zone and land the water bottle upright within the volunteer’s attempt limit.',
      acceptedAnswers: [],
      stationCode: 'SPORTS',
    },
    {
      code: 'F07', category: 'FUN', title: 'Back-to-Back Drawing', cellIndex: 13, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Visit Station A004: one teammate describes the target technical icon while the other draws it back-to-back.',
      acceptedAnswers: [],
      stationCode: 'A004',
    },
    {
      code: 'F08', category: 'FUN', title: 'Pitch an Idea', cellIndex: 15, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Visit Cafeteria Hub and deliver a 30-second pitch for an everyday object reimagined as an AI/cloud product.',
      acceptedAnswers: [],
      stationCode: 'CAFETERIA',
    },
    {
      code: 'F09', category: 'FUN', title: 'Tongue Twister', cellIndex: 17, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Visit the Library Checkpoint and recite the assigned tongue twister three times cleanly without stumbling.',
      acceptedAnswers: [],
      stationCode: 'LIBRARY',
    },
    {
      code: 'F10', category: 'FUN', title: 'Vision Board', cellIndex: 19, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Visit SH Photobooth / Seminar Hall and complete the assigned team vision board task.',
      acceptedAnswers: [],
      stationCode: 'SH-PHOTO',
    },
    {
      code: 'F11', category: 'FUN', title: 'Wrong Answers Only', cellIndex: 21, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Visit Cafeteria Hub and survive the volunteer’s rapid-fire Wrong Answers Only round.',
      acceptedAnswers: [],
      stationCode: 'CAFETERIA',
    },
    {
      code: 'F12', category: 'FUN', title: 'Word Building', cellIndex: 23, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Visit the Library Checkpoint and build the required words from the volunteer’s letter tiles.',
      acceptedAnswers: [],
      stationCode: 'LIBRARY',
    },
  ];

  const taskIdByCode = new Map<string, string>();
  for (const t of taskDefs) {
    const id = randomId('tsk_');
    taskIdByCode.set(t.code, id);
    db.prepare(`
      INSERT INTO tasks (
        id, event_id, code, category, title, prompt, code_snippet, image_url,
        validation_type, accepted_answers_json, options_json, normalization_json,
        sequential_order, cell_index, station_id, max_retries
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 15)
    `).run(
      id,
      eventId,
      t.code,
      t.category,
      t.title,
      t.prompt,
      t.codeSnippet || null,
      t.validationType,
      JSON.stringify(t.acceptedAnswers),
      JSON.stringify((t as { options?: string[] }).options || []),
      JSON.stringify({ trim: true, caseInsensitive: true, numericTolerance: 0.0001 }),
      t.seq,
      t.cellIndex,
      stationIdByCode.get(t.stationCode) || null
    );
  }

  // Generate default high-res poster and split into 16 opaque fragments
  const defaultPosterBuf = await generateDefaultPosterBuffer();
  const split = await splitPosterIntoFragments(defaultPosterBuf, 'full-house-2026');

  db.prepare('UPDATE event_settings SET poster_path = ? WHERE event_id = ?').run(split.posterPath, eventId);

  // Assign 16 fragments to 16 distinct task cells (leave 9 cells without a fragment).
  // Use deterministic fair shared mapping across all teams; mark 1 fragment on a post-checkpoint task as final sealed.
  const fragmentTaskCodes = [
    'T01', 'T02', 'T04', 'T05', 'T07', 'T08', 'T10',
    'T11', 'T12', 'T13',
    'F01', 'F03', 'F05', 'F07', 'F09', 'F12',
  ];
  // Shuffle slot assignment cleanly so cell order != poster slot order (deranged)
  const shuffledSlots = [5, 11, 0, 14, 3, 9, 1, 13, 6, 2, 15, 8, 12, 4, 10, 7];

  for (let i = 0; i < 16; i++) {
    const slot = shuffledSlots[i];
    const asset = split.fragments.find((f) => f.slotIndex === slot)!;
    const taskCode = fragmentTaskCodes[i];
    const isFinalSealed = taskCode === 'T13' ? 1 : 0;

    db.prepare(`
      INSERT INTO fragments (id, event_id, opaque_id, correct_slot, assigned_task_id, is_final_sealed, asset_path)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      randomId('frg_'),
      eventId,
      asset.opaqueId,
      asset.slotIndex,
      taskIdByCode.get(taskCode) || null,
      isFinalSealed,
      asset.assetPath
    );
  }

  return eventId;
}
