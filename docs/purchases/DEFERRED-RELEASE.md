# Deferred release activities for PR 228

Local development and validation continue independently. Revisit each gate only when its prerequisite changes.

| Gate | Last evidence | Resume condition and required verification |
| --- | --- | --- |
| GitHub Actions | [Run 47788234730](https://github.com/streakbooks/StreakBooks/actions/runs/47788234730) had a billing rejection on the inspected job | Organisation billing or runner access restored. Run required checks for the actual proposed merge commit and respect protections. |
| Supabase | Target qugoaaizclvkzesptovm was healthy, history through 20261206110000 at last check | Verified target backup and restore exercise available. Compare migration identities, replay and rehearse rollback before applying. |
| Authenticated staging | No dedicated login or storage state in the last environment | Isolated test organisation and credentials available. Validate independent users, RLS, ledger, UI and repeated demo seed. |
| Vercel | Private organisation repository ineligible on current Hobby plan | Eligible private deployment target available. Confirm preview, production configuration, rollback and financial smoke checks. |

These are outstanding release tasks. Do not publish the repository publicly, weaken protection, send supplier messages or execute real transfers.
