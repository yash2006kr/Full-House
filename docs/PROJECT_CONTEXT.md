# Project context · 9 December 2026

FULL HOUSE is the CSE and AWS Student Builder Group competition at Don Bosco Institute of Technology, Bengaluru, on 10 December. Teams, station volunteers and the host use separate devices. The outcome depends on who completes verified work and submits the poster first. Reconnect, authorization and simultaneous writes directly affect standings.

## Sources and unresolved differences

| Source inspected | What it establishes |
|---|---|
| Onboarding brief, 9 December | Current requested behavior, Firebase direction, two ranked finishers, independent Checkpoint 2 timers, one swap board. |
| FullHouse_Event_Flow_Checkpoint_2.pdf | Latest identified flow with both eliminations. Lists A-001, 9:30 AM–2 PM, 30 minutes for Unlock, 45 minutes for sequential Bingo, 15 for first elimination. Five eliminated at each checkpoint. |
| Full_House_Website_SRS.pdf v1.0 and Full_House_Participant_Briefing.pptx | Earlier single-checkpoint flow, final piece at 25, call Bingo; briefing describes 30 minutes for the event. The two-checkpoint flow changes these instructions. SRS distinguishes technical station SH001 from broader venue allocation. |
| Repository main at 6b83fef | Latest commit changes the event venue across the stack to SH001. Both the brief and checkpoint flow specify Seminar Hall A-001. Obtain host confirmation before publishing a venue change. |
| Root README, docs/ARCHITECTURE.md, docs/DEPLOYMENT.md and readiness reports | Historical engineering and operations references. Their verification statements describe earlier runs. |
| Local ignored FULL_HOUSE_Organizer_Master_Key.pdf | Six-page private reference covering unlock, Bingo, checkpoints, volunteers and Reveal. Keep contents private. Seed content requires separate organizer approval. |

The CP2 flow describes a Bingo call; the current brief awards places by accepted server submission. Confirm the host announcement procedure separately. Historical files have several poster designs. Identify the signed-off master and the relationship between the display poster and puzzle art before slicing.

## Inputs still needed

The checkout lacks FULL HOUSE Event Guide Final, the separately named Unlock Questions, Team Quiz Set 4 and Python to C Conversion materials, historical HTML prototypes, annotated bug screenshots and an identified canonical puzzle poster. Provide final versions or confirm which existing material supersedes each. Supply redacted device/browser observations and a staging dataset with station assignments. Source the approved cutoff/tie/incomplete policies and room allocation from organizers. The SRS and revised event flow are already available. Future work needs authorized staging projects and Lovable/GitHub integration access through account invitations and managed secrets. Production credentials are unnecessary for onboarding.
