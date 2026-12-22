# Task board

Kept by the scrum-master agent. Statuses: Backlog, In progress, In QA, In review, Done.

## Backlog

| ID | Task | Owner | Branch | PR | Notes |
|---|---|---|---|---|---|
| T1 | Update local DB for unique GST (`ALTER TABLE vendors ADD UNIQUE KEY uq_vendors_gst (gst_number);`) if created before 22 Dec | Dhruv | | | |
| T3 | FastAPI app + create-vendor endpoint; start Postman collection | backend-dev | | | |
| T4 | List endpoint: pagination, search, filters | backend-dev | | | |
| T5 | Update and delete endpoints | backend-dev | | | |
| T6 | React frontend | frontend-dev | | | |
| T7 | README, screenshots, demo prep | Dhruv | | | |
| T8 | Bonus (only if all the above works): login, CSV export/import, audit log | (unassigned) | | | |

## In progress

| ID | Task | Owner | Branch | PR | Notes |
|---|---|---|---|---|---|

## In QA

| ID | Task | Owner | Branch | PR | Notes |
|---|---|---|---|---|---|

## In review

| ID | Task | Owner | Branch | PR | Notes |
|---|---|---|---|---|---|
| T2 | File-handling module: MIME/size check, naming, save/delete, with tests (pilot) | backend-dev | `claude/T2-file-handling` | | QA round 1 FAIL (6 Windows filename cases), fixed in 2fff8d8; QA round 2 PASS, 466 passed / 2 skipped. Waiting for Gate 2. |

## Done

| ID | Task | Owner | Branch | PR | Notes |
|---|---|---|---|---|---|

## Standups

### 2026-12-22 (afternoon)

- **Done since last standup:** Agent-team PR 7 merged. T2 built by backend-dev; QA round 1 found 6 Windows filename issues, developer fixed them, QA round 2 passed.
- **Doing next:** T2 waiting for Dhruv's Gate 2, then its PR; then T3.
- **Blocked:** nothing.

### 2026-12-22

- **Done since last standup:** Agent team setup built on branch `claude/agent-team`: role agents (scrum-master, backend-dev, frontend-dev, qa-tester), this board, tech-lead rules in CLAUDE.md. Not yet pushed or merged.
- **Doing next:** Nothing on the board has started; T1 to T8 are in Backlog.
- **Blocked:** nothing.
