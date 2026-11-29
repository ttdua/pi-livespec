## MODIFIED Requirements

### Requirement: New dependency follow-up
After a valid approved `new-dependency` result, the next step SHALL name the follow-up of its choice until that follow-up is done:
- `A`: `change_park`, done when a `parked` record is newer than the result;
- `B` and `C`: `unit_amend`, done when an approved `amendment` result is newer than the result;
- `D` with `drop`: `change_close --abandon <reason>`, which also closes the change's open draft pull request (change-close "Closed without merge"); with a ready open pull request the step SHALL say to close it on the forge first; done when the issue is closed;
- `split`: `change_split` with the units not done, done when a `stale` comment listing `plan` is newer than the result.

`D` with `shape` has no follow-up beyond the phase move.

#### Scenario: Follow-up of B ends with the amendment
- **WHEN** the human chose B and a later `unit_amend --add` was approved
- **THEN** the next step no longer names `unit_amend` for the dependency

