# Event rules and workflows

| Stage | Operator and participant workflow | Acceptance condition |
|---|---|---|
| Entry | Host prepares roster, assigns question sets and starts a fresh run. Teams enter their assigned identity. | Backend admits one active device per team. Same authorized tab can refresh. Old run sessions cannot mutate the new run. Staff entry stays off public landing. |
| Unlock | Team solves five assigned questions and combines the five characters in order. | Server verifies all five solves and the code, timestamps one transition and opens the first technical task. |
| Bingo Mayhem | Complete the first ten technical tasks in sequence on the 5×5 card. | Tenth verified completion freezes the team's CP1 time. Host previews ranking, then confirms five eliminations. |
| Open card | Qualified teams can do three technical and twelve fun tasks in any order. Volunteers scan the task QR at a station. | An accepted scan verifies one physical task once. Volunteer has no manual team search, task picker or approval. All devices converge after reconnect. |
| Checkpoint 2 | Host explicitly starts timing. Each team stops independently at verified 25/25. Other teams continue. | Record server completion time even if the final task is physical. Host reviews ranks and confirms qualification before Reveal. The revised flow specifies five eliminations. |
| Reveal | Qualified teams receive the final piece and rearrange all 16 distinct tiles from the same poster in one mixed 4×4 board. Occupied positions swap. | Backend validates the permutation and awards the first and second distinct correct teams exactly once. Submission retries preserve placing. |
| New run | Host archives the completed run and activates a fresh ID. | Preserve historical ranks, scans and audit records. New gameplay starts empty for every team. |

Organizers must approve incomplete-team handling and tie-breaks before competition. Record time basis, pause accounting, cutoff and policies in the run configuration. Older materials describe a spoken Bingo call and earlier fragment release. See PROJECT_CONTEXT.md for source differences. The event timer shown on phones is informational; the server decides rank.
