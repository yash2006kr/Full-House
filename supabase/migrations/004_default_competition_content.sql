-- FULL HOUSE Competition Platform — Migration 004
-- Idempotently initializes official competition content (stations, 3 Round 1 riddle sets,
-- 25 Round 2 Bingo tasks) when the active event has no content yet. Zero test teams are seeded.

DO $$
DECLARE
  v_event_id UUID;
  v_sh001 UUID;
  v_a004 UUID;
  v_photo UUID;
  v_lib UUID;
  v_sports UUID;
  v_cafe UUID;
  v_task_count INTEGER;
BEGIN
  SELECT id INTO v_event_id FROM events WHERE is_demo = FALSE ORDER BY created_at ASC LIMIT 1;
  IF v_event_id IS NULL THEN
    INSERT INTO events (slug, name, status, is_demo)
    VALUES ('full-house-live', 'FULL HOUSE', 'DRAFT', FALSE)
    ON CONFLICT (slug) DO NOTHING
    RETURNING id INTO v_event_id;
    IF v_event_id IS NULL THEN
      SELECT id INTO v_event_id FROM events WHERE slug = 'full-house-live' LIMIT 1;
    END IF;
  END IF;

  INSERT INTO event_settings (event_id, scoring_mode, leaderboard_visible)
  VALUES (v_event_id, 'OFFICIAL_SRS', TRUE)
  ON CONFLICT (event_id) DO NOTHING;

  -- Update default schedule/gameplay alignment (non-destructive if already customized)
  UPDATE event_settings
  SET
    timers_json = jsonb_build_object(
      'totalDurationMinutes', 240,
      'checkpointDeadlineMinutes', 75,
      'round1LabelDurationMin', 30,
      'round2LabelDurationMin', 45,
      'round3LabelDurationMin', 45,
      'scheduledStartAt', '2026-12-10T10:00:00+05:30'
    )
  WHERE event_id = v_event_id AND (timers_json = '{}'::jsonb OR timers_json IS NULL);

  SELECT COUNT(*) INTO v_task_count FROM tasks WHERE event_id = v_event_id;
  IF v_task_count > 0 THEN
    RETURN;
  END IF;

  -- 1. Stations
  INSERT INTO stations (event_id, code, name, location_label, description) VALUES
    (v_event_id, 'SH001', 'Seminar Hall A-001 / SH001', 'Seminar Hall A-001', 'Primary technical verification & online challenge hall'),
    (v_event_id, 'A004', 'Station A004', 'Room A004', 'Physical challenge zone A004'),
    (v_event_id, 'SH-PHOTO', 'Photobooth & Memory', 'Seminar Hall Foyer', 'Photobooth and memory card station'),
    (v_event_id, 'LIBRARY', 'Library Checkpoint', 'Central Library', 'Word building and tongue twister station'),
    (v_event_id, 'SPORTS', 'Sports Zone', 'Sports Court', 'Timer challenge and bottle flip station'),
    (v_event_id, 'CAFETERIA', 'Cafeteria Hub', 'Campus Cafeteria', 'Pitch, emoji decode, and wrong answers only')
  ON CONFLICT (event_id, code) DO NOTHING;

  SELECT id INTO v_sh001 FROM stations WHERE event_id = v_event_id AND code = 'SH001';
  SELECT id INTO v_a004 FROM stations WHERE event_id = v_event_id AND code = 'A004';
  SELECT id INTO v_photo FROM stations WHERE event_id = v_event_id AND code = 'SH-PHOTO';
  SELECT id INTO v_lib FROM stations WHERE event_id = v_event_id AND code = 'LIBRARY';
  SELECT id INTO v_sports FROM stations WHERE event_id = v_event_id AND code = 'SPORTS';
  SELECT id INTO v_cafe FROM stations WHERE event_id = v_event_id AND code = 'CAFETERIA';

  -- 2. Round 1 Riddle Sets
  INSERT INTO unlock_question_sets (event_id, set_number, title, description, passcode_length) VALUES
    (v_event_id, 1, 'Set 1 — FISH9', 'Balanced Round 1 dossier set 1', 5),
    (v_event_id, 2, 'Set 2 — BEAR2', 'Balanced Round 1 dossier set 2', 5),
    (v_event_id, 3, 'Set 3 — KITE5', 'Balanced Round 1 dossier set 3', 5)
  ON CONFLICT (event_id, set_number) DO NOTHING;

  -- 3. Round 1 Unlock Questions (15 riddles across 3 sets)
  INSERT INTO unlock_questions (event_id, set_number, question_order, title, dossier_tag, prompt, hint, accepted_answers_json, normalization_json, code_character, max_retries) VALUES
    (v_event_id, 1, 1, 'Riddle Code Game — Question 1', 'SET 1 // RIDDLE 01', 'I''m not alive, but I grow. I have no lungs, but I need air. I have no mouth, but water kills me. What am I?', 'Think of something that needs air but isn''t alive.', '["FIRE"]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, 'F', 15),
    (v_event_id, 1, 2, 'Riddle Code Game — Question 2', 'SET 1 // RIDDLE 02', 'I''m a solid when I''m cold and a puddle when I''m warm. What am I?', NULL, '["ICE"]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, 'I', 15),
    (v_event_id, 1, 3, 'Riddle Code Game — Question 3', 'SET 1 // RIDDLE 03', 'I''m full of holes, yet I can still hold water. What am I?', NULL, '["SPONGE"]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, 'S', 15),
    (v_event_id, 1, 4, 'Riddle Code Game — Question 4', 'SET 1 // RIDDLE 04', 'What is 2 + 2 × 3? Turn your answer into a letter (1 = A, 2 = B, and so on).', 'Remember the order of operations.', '["H"]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, 'H', 15),
    (v_event_id, 1, 5, 'Riddle Code Game — Question 5', 'SET 1 // RIDDLE 05', 'A farmer has 17 sheep. All but 9 run away. How many sheep are left?', 'Read the wording slowly. Every word matters.', '["9","NINE"]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, '9', 15),

    (v_event_id, 2, 1, 'Riddle Code Game — Question 1', 'SET 2 // RIDDLE 01', 'I have a neck but no head, and a cap but no hair. What am I?', 'Think of something you drink from.', '["BOTTLE"]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, 'B', 15),
    (v_event_id, 2, 2, 'Riddle Code Game — Question 2', 'SET 2 // RIDDLE 02', 'I have no doors or windows, but something golden hides inside me. What am I?', NULL, '["EGG"]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, 'E', 15),
    (v_event_id, 2, 3, 'Riddle Code Game — Question 3', 'SET 2 // RIDDLE 03', 'I''m red or green, crunchy, and said to keep the doctor away. What am I?', NULL, '["APPLE"]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, 'A', 15),
    (v_event_id, 2, 4, 'Riddle Code Game — Question 4', 'SET 2 // RIDDLE 04', 'What is 20 - 4 ÷ 2? Turn your answer into a letter (1 = A, 2 = B, and so on).', 'Remember the order of operations.', '["R"]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, 'R', 15),
    (v_event_id, 2, 5, 'Riddle Code Game — Question 5', 'SET 2 // RIDDLE 05', 'You have 3 apples and you take away 2. How many apples do you have?', 'Check carefully who the question is asking about.', '["2","TWO"]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, '2', 15),

    (v_event_id, 3, 1, 'Riddle Code Game — Question 1', 'SET 3 // RIDDLE 01', 'I have keys but open no locks, and space but no room. You can enter, but you can''t go outside. What am I?', 'You use it with your fingers every day.', '["KEYBOARD"]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, 'K', 15),
    (v_event_id, 3, 2, 'Riddle Code Game — Question 2', 'SET 3 // RIDDLE 02', 'I''m black or blue, and a pen can''t work without me. What am I?', NULL, '["INK"]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, 'I', 15),
    (v_event_id, 3, 3, 'Riddle Code Game — Question 3', 'SET 3 // RIDDLE 03', 'I have leaves but I''m not a book, and a trunk but no suitcase. What am I?', NULL, '["TREE"]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, 'T', 15),
    (v_event_id, 3, 4, 'Riddle Code Game — Question 4', 'SET 3 // RIDDLE 04', 'What is 2 + 6 ÷ 2? Turn your answer into a letter (1 = A, 2 = B, and so on).', 'Remember the order of operations.', '["E"]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, 'E', 15),
    (v_event_id, 3, 5, 'Riddle Code Game — Question 5', 'SET 3 // RIDDLE 05', 'A mother has 4 daughters, and each daughter has exactly one brother. How many children does she have in total?', 'Does every daughter need a different brother?', '["5","FIVE"]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, '5', 15)
  ON CONFLICT (event_id, set_number, question_order) DO NOTHING;

  -- 4. Round 2 Bingo 5x5 Tasks (T01-T13 Technical, F01-F12 Physical)
  INSERT INTO tasks (event_id, code, category, title, prompt, code_snippet, validation_type, accepted_answers_json, options_json, normalization_json, sequential_order, cell_index, station_id, max_retries) VALUES
    (v_event_id, 'T01', 'TECHNICAL', 'Predict Output 1 (Word Output)', 'Inspect the Python snippet and enter the exact single-word output printed to stdout.', E's = "FULLHOUSE"\nprint(s[4:9])', 'TEXT', '["HOUSE"]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true,"numericTolerance":0.0001}'::jsonb, 1, 0, v_sh001, 15),
    (v_event_id, 'T02', 'TECHNICAL', 'Decode Encrypted Message', 'Decode the Caesar cipher (encoded with +3 shift forward; shift back 3 letters): "KHOOR"', NULL, 'TEXT', '["HELLO"]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true,"numericTolerance":0.0001}'::jsonb, 2, 2, v_sh001, 15),
    (v_event_id, 'T03', 'TECHNICAL', 'Solve Math Equation', 'Solve for x: 3x + 7 = 28', NULL, 'NUMERIC', '["7"]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true,"numericTolerance":0.0001}'::jsonb, 3, 4, v_sh001, 15),
    (v_event_id, 'T04', 'TECHNICAL', 'Get Output 2 (PEMDAS)', 'Evaluate the arithmetic expression strictly using PEMDAS / BODMAS order of operations:', '8 + 12 / 4 * (3 + 2) - 5', 'NUMERIC', '["18"]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true,"numericTolerance":0.0001}'::jsonb, 4, 6, v_sh001, 15),
    (v_event_id, 'T05', 'TECHNICAL', 'Aptitude Question 1', 'Find the next number in the sequence: 2, 6, 12, 20, 30, ?', NULL, 'NUMERIC', '["42"]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true,"numericTolerance":0.0001}'::jsonb, 5, 8, v_sh001, 15),
    (v_event_id, 'T06', 'TECHNICAL', 'Aptitude Question 2', 'A server processes 120 requests every 3 minutes. At this constant rate, how many requests does it process in 7.5 minutes?', NULL, 'MCQ', '["300"]'::jsonb, '["240","280","300","320"]'::jsonb, '{"trim":true,"caseInsensitive":true,"numericTolerance":0.0001}'::jsonb, 6, 10, v_sh001, 15),
    (v_event_id, 'T07', 'TECHNICAL', 'Unscramble the Word', 'Unscramble the letters to identify a core computer science concept: "M R A O G L I T H"', NULL, 'TEXT', '["ALGORITHM"]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true,"numericTolerance":0.0001}'::jsonb, 7, 12, v_sh001, 15),
    (v_event_id, 'T08', 'TECHNICAL', 'Binary Code', 'Decode the 8-bit ASCII binary sequence into English text:', '01001000 01001001', 'TEXT', '["HI"]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true,"numericTolerance":0.0001}'::jsonb, 8, 14, v_sh001, 15),
    (v_event_id, 'T09', 'TECHNICAL', 'Guess Component / Logo', 'Identify the non-volatile firmware interface initialized on PC boot before the OS kernel loads (4-letter acronym, successor to legacy BIOS).', '[ COMPONENT TAG: SYSTEM FIRMWARE // 4 LETTERS ]', 'TEXT', '["UEFI"]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true,"numericTolerance":0.0001}'::jsonb, 9, 16, v_sh001, 15),
    (v_event_id, 'T10', 'TECHNICAL', 'Guess Full Form', 'What is the full expansion of the networking acronym "HTTP"?', NULL, 'TEXT', '["HYPERTEXT TRANSFER PROTOCOL","HYPER TEXT TRANSFER PROTOCOL"]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true,"numericTolerance":0.0001}'::jsonb, 10, 18, v_sh001, 15),
    (v_event_id, 'T11', 'TECHNICAL', 'Predict the Output', 'Predict the integer printed by this Python loop:', E'total = 0\nfor i in range(1, 5):\n    total += i * 2\nprint(total)', 'NUMERIC', '["20"]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true,"numericTolerance":0.0001}'::jsonb, NULL, 20, v_sh001, 15),
    (v_event_id, 'T12', 'TECHNICAL', 'Solve Algebraic Expression', 'If a = 4 and b = 3, compute the value of: 2a^2 - 3ab + b^2', NULL, 'NUMERIC', '["5"]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true,"numericTolerance":0.0001}'::jsonb, NULL, 22, v_sh001, 15),
    (v_event_id, 'T13', 'TECHNICAL', 'Aptitude Question 3', 'A data transfer completes 40% in 12 seconds. How many total seconds does the entire 100% transfer take at constant speed?', NULL, 'NUMERIC', '["30"]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true,"numericTolerance":0.0001}'::jsonb, NULL, 24, v_sh001, 15),

    (v_event_id, 'F01', 'FUN', 'Rock Paper Scissors', 'Report to Station A004 and defeat the station volunteer in Rock Paper Scissors (best of 3). Tap Request Verification QR for the volunteer to scan.', NULL, 'PHYSICAL', '[]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, NULL, 1, v_a004, 15),
    (v_event_id, 'F02', 'FUN', 'Higher or Lower', 'Report to Station A004 and complete the Higher or Lower card prediction streak, then show your task QR to the volunteer.', NULL, 'PHYSICAL', '[]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, NULL, 3, v_a004, 15),
    (v_event_id, 'F03', 'FUN', 'Timer Challenge', 'Report to Sports Zone and hit the exact target timing mark as instructed by the volunteer, then present your task QR.', NULL, 'PHYSICAL', '[]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, NULL, 5, v_sports, 15),
    (v_event_id, 'F04', 'FUN', 'Photobooth / Memory Cards', 'Visit the Photobooth station and complete the memory cards or team photo challenge, then let the volunteer scan your task QR.', NULL, 'PHYSICAL', '[]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, NULL, 7, v_photo, 15),
    (v_event_id, 'F05', 'FUN', 'Decode the Emoji', 'Visit Cafeteria Hub and decode the volunteer''s emoji phrase puzzle, then show your verification QR.', NULL, 'PHYSICAL', '[]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, NULL, 9, v_cafe, 15),
    (v_event_id, 'F06', 'FUN', 'Bottle Flip', 'Report to Sports Zone and land the water bottle upright within the volunteer''s attempt limit, then show your task QR.', NULL, 'PHYSICAL', '[]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, NULL, 11, v_sports, 15),
    (v_event_id, 'F07', 'FUN', 'Back-to-Back Drawing', 'Visit Station A004: one teammate describes the icon while another draws it back-to-back. Present your task QR once approved.', NULL, 'PHYSICAL', '[]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, NULL, 13, v_a004, 15),
    (v_event_id, 'F08', 'FUN', 'Pitch an Idea', 'Visit Cafeteria Hub and deliver a 1-minute tech idea pitch, then let the station volunteer scan your task QR.', NULL, 'PHYSICAL', '[]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, NULL, 15, v_cafe, 15),
    (v_event_id, 'F09', 'FUN', 'Tongue Twister', 'Visit Library Checkpoint and repeat the assigned tongue twister three times cleanly, then present your task QR.', NULL, 'PHYSICAL', '[]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, NULL, 17, v_lib, 15),
    (v_event_id, 'F10', 'FUN', 'Vision Board', 'Visit Photobooth / Seminar Hall Foyer and complete the team vision board activity, then show your task QR.', NULL, 'PHYSICAL', '[]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, NULL, 19, v_photo, 15),
    (v_event_id, 'F11', 'FUN', 'Wrong Answers Only', 'Visit Cafeteria Hub and complete the volunteer-led Wrong Answers Only rapid round, then show your task QR.', NULL, 'PHYSICAL', '[]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, NULL, 21, v_cafe, 15),
    (v_event_id, 'F12', 'FUN', 'Word Building', 'Visit Library Checkpoint and build the required words from the volunteer''s letter tiles, then show your task QR.', NULL, 'PHYSICAL', '[]'::jsonb, '[]'::jsonb, '{"trim":true,"caseInsensitive":true}'::jsonb, NULL, 23, v_lib, 15)
  ON CONFLICT (event_id, code) DO NOTHING;
END $$;
