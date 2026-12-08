import { db } from './db.js';
import { config } from './config.js';
import { encryptServerSecret, hashSecret, hmacLookup, randomId } from './security.js';
import { generateDefaultPosterBuffer, splitPosterIntoFragments } from './poster.js';

async function createEventInstance(opts: {
  isDemo: boolean;
  slug: string;
  name: string;
  includeStaff: boolean;
}): Promise<string> {
  const now = new Date().toISOString();
  const eventId = randomId(opts.isDemo ? 'evt_demo_' : 'evt_');
  const commonCode = opts.isDemo ? config.defaultDemoTeamAccessCode : config.defaultCommonTeamAccessCode;
  const codeHash = hashSecret(commonCode);
  const codeEncrypted = encryptServerSecret(commonCode);

  db.prepare(`
    INSERT INTO events (
      id, slug, name, status, checkpoint_status, checkpoint2_status,
      is_demo, common_access_code_hash, common_access_code_encrypted, common_access_code_version, common_access_code_updated_at,
      config_frozen, tx_counter, created_at, updated_at
    ) VALUES (?, ?, ?, 'READY', 'OPEN', 'OPEN', ?, ?, ?, 1, ?, 0, 0, ?, ?)
  `).run(
    eventId,
    opts.slug,
    opts.name,
    opts.isDemo ? 1 : 0,
    codeHash,
    codeEncrypted,
    now,
    now,
    now
  );

  db.prepare(`
    INSERT INTO event_access_codes (
      id, event_id, version_number, code_hash, code_ciphertext, is_active, created_by, reason, emergency_override, created_at
    ) VALUES (?, ?, 1, ?, ?, 1, NULL, 'Initial event 4-digit common access code', 0, ?)
  `).run(randomId('eac_'), eventId, codeHash, codeEncrypted, now);

  const branding = {
    title: 'FULL HOUSE',
    tagline: 'FILL EVERY BOX TO CLAIM THE HOUSE!',
    supportingTagline: 'THREE ROUNDS. ONE MYSTERY POSTER.',
    subtitle: 'Christmas Fest 2026',
    institution: 'Don Bosco Institute of Technology',
    department: 'Department of Computer Science and Engineering',
    association: 'AWS Student Builder Group, DBIT',
    eventDate: 'Thursday, 10 December 2026',
    startTime: '9:30 AM',
    scheduleSummary: '9:30 AM – 2:00 PM',
    venue: 'Seminar Hall A-001',
    workingVenueNote: 'Technical tasks take place in Seminar Hall A-001 / SH001 as confirmed by the host.',
    coordinator: 'Mrs. Champa C H & Mrs. Shambhavi',
    incidentBriefing:
      'FULL HOUSE is a three-round team challenge built around technical problem-solving, physical campus challenges, and puzzle reconstruction. Unlock your 5×5 Bingo card in Round 1, complete all 25 tasks across Round 2 to collect hidden poster fragments, and race to reconstruct the mystery poster in Round 3.',
    rulesSummary: [
      'Round 1 (Unlock): Solve five sequential questions one at a time to obtain your 5-character unlock code.',
      'Round 2 (Bingo Mayhem): 5×5 card with 13 technical and 12 physical tasks. First 10 technical tasks unlock sequentially.',
      'Checkpoint 1: After completing T10, rankings freeze at Checkpoint 1 and five teams are eliminated.',
      'Physical Tasks: Generate a single-use task QR on your phone and have a Station Volunteer scan it for automatic approval.',
      'Round 3 (Reveal): Complete all 25 tasks to unseal the 16th fragment, drag-and-drop all 16 pieces into place, and call BINGO!',
    ],
    timezone: 'Asia/Kolkata',
    schedule: [
      { time: '9:30 – 9:50 AM', activity: 'Settling down & registrations', notes: 'Participant check-in, team IDs and website sign-in.' },
      { time: '9:50 – 10:00 AM', activity: 'Introduction to Full House', notes: 'Briefing on the three rounds, rules and station procedures.' },
      { time: '10:00 – 10:30 AM', activity: 'Round 01: Unlock (30 min)', notes: 'Solve five questions to obtain the five-character code and unlock the 5 × 5 card.' },
      { time: '10:30 – 11:15 AM', activity: 'Round 02: Bingo Mayhem (45 min)', notes: 'Complete the first ten technical tasks sequentially. Bingo pauses at Checkpoint 1.' },
      { time: '11:15 – 11:30 AM', activity: 'Checkpoint 1: Elimination (15 min)', notes: 'Pause gameplay, verify the time leaderboard, eliminate five teams and announce qualifiers.' },
      { time: '11:30 AM onwards', activity: 'Round 02: Bingo Mayhem resumes', notes: 'All remaining 15 tasks open together: 3 technical and 12 fun tasks. Continue until all 25 are verified.' },
      { time: 'On completing 25/25', activity: 'Round 03: Reveal', notes: 'Automatically unlock the final fragment for each team. Rebuild the 4 × 4 poster and call "Bingo!"' },
      { time: '1:45 – 2:00 PM', activity: 'Winner announcement & prizes', notes: 'Verify the winning submission, announce results and distribute prizes.' },
    ],
  };

  const timers = {
    totalDurationMinutes: 240,
    checkpointDeadlineMinutes: 75,
    round1LabelDurationMin: 30,
    round2LabelDurationMin: 45,
    round3LabelDurationMin: 45,
    scheduledStartAt: '2026-12-10T04:30:00.000Z',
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
    winnerPolicyMode: 'DIGITAL_FIRST_VALID',
    checkpoint2: {
      enabled: false,
      triggerMode: 'ON_25_COMPLETE',
      rankingRule: 'ELAPSED_TIME_25',
      eliminationCount: 5,
      approvedByOrganizer: false,
    },
    penalties: {
      tabSwitchPenaltyPoints: 2,
      questionRetryPenaltyPoints: 1,
      maxTabWarnings: 3,
      allowNegativeScore: false,
      penaltiesAffectPublicPoints: true,
      tabMonitoringEnabled: true,
      applyRetryPenaltyInRound1: true,
      applyRetryPenaltyInRound2: true,
      publicShowWarningCount: true,
      penaltyPolicyConfirmed: true,
    },
  };

  const feedback = {
    enabled: true,
    mandatory: false,
    title: 'Checkpoint 1 — Participant Feedback',
    questions: [
      { id: 'difficulty', label: 'How challenging were the first 10 technical tasks?', type: 'rating', required: true },
      { id: 'clarity', label: 'Were the task prompts and station instructions clear?', type: 'rating', required: true },
      { id: 'notes', label: 'Any suggestions or notes for the organizers?', type: 'text', required: false },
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
    stages: [],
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

  const stationDefs = [
    { code: 'SH001', name: 'Seminar Hall A-001 / SH001', location_label: 'Seminar Hall A-001', description: 'Primary technical verification & online challenge hall' },
    { code: 'A004', name: 'Station A004', location_label: 'Room A004', description: 'Physical challenge zone A004' },
    { code: 'SH-PHOTO', name: 'Photobooth & Memory', location_label: 'Seminar Hall Foyer', description: 'Photobooth and memory card station' },
    { code: 'LIBRARY', name: 'Library Checkpoint', location_label: 'Central Library', description: 'Word building and tongue twister station' },
    { code: 'SPORTS', name: 'Sports Zone', location_label: 'Sports Court', description: 'Timer challenge and bottle flip station' },
    { code: 'CAFETERIA', name: 'Cafeteria Hub', location_label: 'Campus Cafeteria', description: 'Pitch, emoji decode, and wrong answers only' },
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

  // Staff Accounts with single-field access codes (seeded on live event only)
  if (opts.includeStaff) {
    const staffDefs = [
      { username: 'superadmin', displayName: 'Super Administrator', role: 'SUPER_ADMIN', accessCode: config.defaultSuperAdminAccessCode, stationCode: null },
      { username: 'admin', displayName: 'Event Administrator', role: 'EVENT_ADMIN', accessCode: config.defaultAdminAccessCode, stationCode: null },
      { username: 'vol_a004', displayName: 'Volunteer — Station A004', role: 'STATION_VOLUNTEER', accessCode: 'VOL-A004', stationCode: 'A004' },
      { username: 'vol_sh', displayName: 'Volunteer — Photobooth', role: 'STATION_VOLUNTEER', accessCode: 'VOL-SH01', stationCode: 'SH-PHOTO' },
      { username: 'vol_library', displayName: 'Volunteer — Library', role: 'STATION_VOLUNTEER', accessCode: 'VOL-LIB1', stationCode: 'LIBRARY' },
      { username: 'vol_sports', displayName: 'Volunteer — Sports Zone', role: 'STATION_VOLUNTEER', accessCode: 'VOL-SPT1', stationCode: 'SPORTS' },
      { username: 'vol_cafeteria', displayName: 'Volunteer — Cafeteria', role: 'STATION_VOLUNTEER', accessCode: 'VOL-CAF1', stationCode: 'CAFETERIA' },
      { username: 'vol_roaming', displayName: 'Roaming Volunteer (All Stations)', role: 'STATION_VOLUNTEER', accessCode: 'VOL-ROAM', stationCode: null },
    ];

    for (const s of staffDefs) {
      db.prepare(`
        INSERT INTO staff_users (id, event_id, username, display_name, role, password_hash, access_code_hmac, assigned_station_id, active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `).run(
        `usr_${s.username}`,
        eventId,
        s.username,
        s.displayName,
        s.role,
        hashSecret(s.accessCode),
        hmacLookup(`staff_code:${s.accessCode}`),
        s.stationCode ? stationIdByCode.get(s.stationCode) || null : null,
        now
      );
    }
  }

  // Round 1 Unlock Questions — Three Balanced Riddle Code Game Sets (FISH9, BEAR2, KITE5)
  const unlockDefs: Array<{
    setNumber: 1 | 2 | 3;
    order: number;
    dossierTag: string;
    title: string;
    prompt: string;
    hint: string | null;
    acceptedAnswers: string[];
    codeCharacter: string;
  }> = [
    // SET 1 — FISH9
    {
      setNumber: 1,
      order: 1,
      dossierTag: 'SET 1 // RIDDLE 01',
      title: 'Riddle Code Game — Question 1',
      prompt: "I'm not alive, but I grow. I have no lungs, but I need air. I have no mouth, but water kills me. What am I?",
      hint: "Think of something that needs air but isn't alive.",
      acceptedAnswers: ['FIRE'],
      codeCharacter: 'F',
    },
    {
      setNumber: 1,
      order: 2,
      dossierTag: 'SET 1 // RIDDLE 02',
      title: 'Riddle Code Game — Question 2',
      prompt: "I'm a solid when I'm cold and a puddle when I'm warm. What am I?",
      hint: null,
      acceptedAnswers: ['ICE'],
      codeCharacter: 'I',
    },
    {
      setNumber: 1,
      order: 3,
      dossierTag: 'SET 1 // RIDDLE 03',
      title: 'Riddle Code Game — Question 3',
      prompt: "I'm full of holes, yet I can still hold water. What am I?",
      hint: null,
      acceptedAnswers: ['SPONGE'],
      codeCharacter: 'S',
    },
    {
      setNumber: 1,
      order: 4,
      dossierTag: 'SET 1 // RIDDLE 04',
      title: 'Riddle Code Game — Question 4',
      prompt: 'What is 2 + 2 × 3? Turn your answer into a letter (1 = A, 2 = B, and so on).',
      hint: 'Remember the order of operations.',
      acceptedAnswers: ['H'],
      codeCharacter: 'H',
    },
    {
      setNumber: 1,
      order: 5,
      dossierTag: 'SET 1 // RIDDLE 05',
      title: 'Riddle Code Game — Question 5',
      prompt: 'A farmer has 17 sheep. All but 9 run away. How many sheep are left?',
      hint: 'Read the wording slowly. Every word matters.',
      acceptedAnswers: ['9', 'NINE'],
      codeCharacter: '9',
    },
    // SET 2 — BEAR2
    {
      setNumber: 2,
      order: 1,
      dossierTag: 'SET 2 // RIDDLE 01',
      title: 'Riddle Code Game — Question 1',
      prompt: 'I have a neck but no head, and a cap but no hair. What am I?',
      hint: 'Think of something you drink from.',
      acceptedAnswers: ['BOTTLE'],
      codeCharacter: 'B',
    },
    {
      setNumber: 2,
      order: 2,
      dossierTag: 'SET 2 // RIDDLE 02',
      title: 'Riddle Code Game — Question 2',
      prompt: 'I have no doors or windows, but something golden hides inside me. What am I?',
      hint: null,
      acceptedAnswers: ['EGG'],
      codeCharacter: 'E',
    },
    {
      setNumber: 2,
      order: 3,
      dossierTag: 'SET 2 // RIDDLE 03',
      title: 'Riddle Code Game — Question 3',
      prompt: "I'm red or green, crunchy, and said to keep the doctor away. What am I?",
      hint: null,
      acceptedAnswers: ['APPLE'],
      codeCharacter: 'A',
    },
    {
      setNumber: 2,
      order: 4,
      dossierTag: 'SET 2 // RIDDLE 04',
      title: 'Riddle Code Game — Question 4',
      prompt: 'What is 20 - 4 ÷ 2? Turn your answer into a letter (1 = A, 2 = B, and so on).',
      hint: 'Remember the order of operations.',
      acceptedAnswers: ['R'],
      codeCharacter: 'R',
    },
    {
      setNumber: 2,
      order: 5,
      dossierTag: 'SET 2 // RIDDLE 05',
      title: 'Riddle Code Game — Question 5',
      prompt: 'You have 3 apples and you take away 2. How many apples do you have?',
      hint: 'Check carefully who the question is asking about.',
      acceptedAnswers: ['2', 'TWO'],
      codeCharacter: '2',
    },
    // SET 3 — KITE5
    {
      setNumber: 3,
      order: 1,
      dossierTag: 'SET 3 // RIDDLE 01',
      title: 'Riddle Code Game — Question 1',
      prompt: "I have keys but open no locks, and space but no room. You can enter, but you can't go outside. What am I?",
      hint: 'You use it with your fingers every day.',
      acceptedAnswers: ['KEYBOARD'],
      codeCharacter: 'K',
    },
    {
      setNumber: 3,
      order: 2,
      dossierTag: 'SET 3 // RIDDLE 02',
      title: 'Riddle Code Game — Question 2',
      prompt: "I'm black or blue, and a pen can't work without me. What am I?",
      hint: null,
      acceptedAnswers: ['INK'],
      codeCharacter: 'I',
    },
    {
      setNumber: 3,
      order: 3,
      dossierTag: 'SET 3 // RIDDLE 03',
      title: 'Riddle Code Game — Question 3',
      prompt: "I have leaves but I'm not a book, and a trunk but no suitcase. What am I?",
      hint: null,
      acceptedAnswers: ['TREE'],
      codeCharacter: 'T',
    },
    {
      setNumber: 3,
      order: 4,
      dossierTag: 'SET 3 // RIDDLE 04',
      title: 'Riddle Code Game — Question 4',
      prompt: 'What is 2 + 6 ÷ 2? Turn your answer into a letter (1 = A, 2 = B, and so on).',
      hint: 'Remember the order of operations.',
      acceptedAnswers: ['E'],
      codeCharacter: 'E',
    },
    {
      setNumber: 3,
      order: 5,
      dossierTag: 'SET 3 // RIDDLE 05',
      title: 'Riddle Code Game — Question 5',
      prompt: 'A mother has 4 daughters, and each daughter has exactly one brother. How many children does she have in total?',
      hint: 'Does every daughter need a different brother?',
      acceptedAnswers: ['5', 'FIVE'],
      codeCharacter: '5',
    },
  ];

  for (const q of unlockDefs) {
    db.prepare(`
      INSERT INTO unlock_questions (
        id, event_id, set_number, question_order, title, dossier_tag, prompt, hint,
        accepted_answers_json, normalization_json, code_character, max_retries
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 15)
    `).run(
      randomId('uq_'),
      eventId,
      q.setNumber,
      q.order,
      q.title,
      q.dossierTag,
      q.prompt,
      q.hint,
      JSON.stringify(q.acceptedAnswers),
      JSON.stringify({ trim: true, caseInsensitive: true }),
      q.codeCharacter
    );
  }

  // 25 Tasks (13 Technical T01-T13 + 12 Fun/Physical F01-F12) in 5x5 layout
  const taskDefs = [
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
      prompt: 'Decode the Caesar cipher (encoded with +3 shift forward; shift back 3 letters): "KHOOR"',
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
      prompt: 'Identify the non-volatile firmware interface initialized on PC boot before the OS kernel loads (4-letter acronym, successor to legacy BIOS).',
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
    {
      code: 'F01', category: 'FUN', title: 'Rock Paper Scissors', cellIndex: 1, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Report to Station A004 and defeat the station volunteer in Rock Paper Scissors (best of 3). Tap Request Verification QR for the volunteer to scan.',
      acceptedAnswers: [],
      stationCode: 'A004',
    },
    {
      code: 'F02', category: 'FUN', title: 'Higher or Lower', cellIndex: 3, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Report to Station A004 and complete the Higher or Lower card prediction streak, then show your task QR to the volunteer.',
      acceptedAnswers: [],
      stationCode: 'A004',
    },
    {
      code: 'F03', category: 'FUN', title: 'Timer Challenge', cellIndex: 5, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Report to Sports Zone and hit the exact target timing mark as instructed by the volunteer, then present your task QR.',
      acceptedAnswers: [],
      stationCode: 'SPORTS',
    },
    {
      code: 'F04', category: 'FUN', title: 'Photobooth / Memory Cards', cellIndex: 7, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Visit the Photobooth station and complete the memory cards or team photo challenge, then let the volunteer scan your task QR.',
      acceptedAnswers: [],
      stationCode: 'SH-PHOTO',
    },
    {
      code: 'F05', category: 'FUN', title: 'Decode the Emoji', cellIndex: 9, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Visit Cafeteria Hub and decode the volunteer’s emoji phrase puzzle, then show your verification QR.',
      acceptedAnswers: [],
      stationCode: 'CAFETERIA',
    },
    {
      code: 'F06', category: 'FUN', title: 'Bottle Flip', cellIndex: 11, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Report to Sports Zone and land the water bottle upright within the volunteer’s attempt limit, then show your task QR.',
      acceptedAnswers: [],
      stationCode: 'SPORTS',
    },
    {
      code: 'F07', category: 'FUN', title: 'Back-to-Back Drawing', cellIndex: 13, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Visit Station A004: one teammate describes the icon while another draws it back-to-back. Present your task QR once approved.',
      acceptedAnswers: [],
      stationCode: 'A004',
    },
    {
      code: 'F08', category: 'FUN', title: 'Pitch an Idea', cellIndex: 15, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Visit Cafeteria Hub and deliver a 1-minute tech idea pitch, then let the station volunteer scan your task QR.',
      acceptedAnswers: [],
      stationCode: 'CAFETERIA',
    },
    {
      code: 'F09', category: 'FUN', title: 'Tongue Twister', cellIndex: 17, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Visit Library Checkpoint and repeat the assigned tongue twister three times cleanly, then present your task QR.',
      acceptedAnswers: [],
      stationCode: 'LIBRARY',
    },
    {
      code: 'F10', category: 'FUN', title: 'Vision Board', cellIndex: 19, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Visit Photobooth / Seminar Hall Foyer and complete the team vision board activity, then show your task QR.',
      acceptedAnswers: [],
      stationCode: 'SH-PHOTO',
    },
    {
      code: 'F11', category: 'FUN', title: 'Wrong Answers Only', cellIndex: 21, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Visit Cafeteria Hub and complete the volunteer-led Wrong Answers Only rapid round, then show your task QR.',
      acceptedAnswers: [],
      stationCode: 'CAFETERIA',
    },
    {
      code: 'F12', category: 'FUN', title: 'Word Building', cellIndex: 23, seq: null,
      validationType: 'PHYSICAL',
      prompt: 'Visit Library Checkpoint and build the required words from the volunteer’s letter tiles, then show your task QR.',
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

  const defaultPosterBuf = await generateDefaultPosterBuffer();
  const split = await splitPosterIntoFragments(defaultPosterBuf, opts.slug);
  db.prepare('UPDATE event_settings SET poster_path = ? WHERE event_id = ?').run(split.posterPath, eventId);

  const fragmentTaskCodes = [
    'T01', 'T02', 'T04', 'T05', 'T07', 'T08', 'T10',
    'T11', 'T12', 'T13',
    'F01', 'F03', 'F05', 'F07', 'F09', 'F12',
  ];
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

function ensureEncryptedAccessCode(eventId: string, defaultCode: string): void {
  const row = db
    .prepare('SELECT common_access_code_hash, common_access_code_encrypted, common_access_code_version FROM events WHERE id = ?')
    .get(eventId) as
    | { common_access_code_hash: string | null; common_access_code_encrypted: string | null; common_access_code_version: number | null }
    | undefined;
  if (!row) return;
  if (!row.common_access_code_hash || !row.common_access_code_encrypted) {
    const now = new Date().toISOString();
    const codeHash = hashSecret(defaultCode);
    const codeEncrypted = encryptServerSecret(defaultCode);
    const ver = row.common_access_code_version || 1;
    db.prepare(`
      UPDATE events
      SET common_access_code_hash = ?, common_access_code_encrypted = ?, common_access_code_version = ?, common_access_code_updated_at = ?
      WHERE id = ?
    `).run(codeHash, codeEncrypted, ver, now, eventId);
    const hasCodeRow = db.prepare('SELECT id FROM event_access_codes WHERE event_id = ?').get(eventId);
    if (!hasCodeRow) {
      db.prepare(`
        INSERT INTO event_access_codes (
          id, event_id, version_number, code_hash, code_ciphertext, is_active, created_by, reason, emergency_override, created_at
        ) VALUES (?, ?, ?, ?, ?, 1, NULL, 'Migrated 4-digit common access code', 0, ?)
      `).run(randomId('eac_'), eventId, ver, codeHash, codeEncrypted, now);
    }
  }
}

export async function ensureDemoEvent(): Promise<string> {
  const existingDemo = db.prepare('SELECT id FROM events WHERE is_demo = 1 LIMIT 1').get() as { id: string } | undefined;
  if (existingDemo) {
    ensureEncryptedAccessCode(existingDemo.id, config.defaultDemoTeamAccessCode);
    return existingDemo.id;
  }

  return createEventInstance({
    isDemo: true,
    slug: 'full-house-demo-2026',
    name: 'FULL HOUSE — Demo Environment',
    includeStaff: false,
  });
}

export async function seedInitialEventIfEmpty(): Promise<string> {
  const existing = db.prepare('SELECT id FROM events WHERE is_demo = 0 LIMIT 1').get() as { id: string } | undefined;
  if (existing) {
    // Ensure existing staff rows have access_code_hmac populated if upgraded from older schema
    const adminsMissingHmac = db
      .prepare("SELECT id, role FROM staff_users WHERE access_code_hmac IS NULL AND role IN ('SUPER_ADMIN', 'EVENT_ADMIN')")
      .all() as Array<{ id: string; role: string }>;
    for (const a of adminsMissingHmac) {
      const code = a.role === 'SUPER_ADMIN' ? config.defaultSuperAdminAccessCode : config.defaultAdminAccessCode;
      db.prepare('UPDATE staff_users SET access_code_hmac = ?, password_hash = ? WHERE id = ?').run(
        hmacLookup(`staff_code:${code}`),
        hashSecret(code),
        a.id
      );
    }
    ensureEncryptedAccessCode(existing.id, config.defaultCommonTeamAccessCode);
    return existing.id;
  }

  const liveId = await createEventInstance({
    isDemo: false,
    slug: 'full-house-2026',
    name: 'FULL HOUSE — Christmas Fest 2026',
    includeStaff: true,
  });
  return liveId;
}
