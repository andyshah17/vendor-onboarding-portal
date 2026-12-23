# Agent Team Setup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Set up four Claude Code role agents, a task board and the tech-lead rules, then prove the setup with a dry run.

**Architecture:** Each role is a Markdown file with YAML frontmatter in `.claude/agents/`, which Claude Code loads as a subagent. The main session is the tech lead; its rules and the two approval gates live in `CLAUDE.md`. Shared state between agents is one file, `docs/board.md`.

**Tech Stack:** Claude Code subagents (`.claude/agents/*.md`), Markdown, git.

**Spec:** `docs/superpowers/specs/2026-12-22-agent-team-design.md`

## Global Constraints

- Branch: all commits on `claude/agent-team`. Never push to `main`; never merge (Angad merges).
- Approval per task: Angad says yes to a task's plan before any agent starts it, and to QA's report before the PR is opened.
- No agent installs packages, changes the database or runs `schema.sql` without Angad's yes.
- Never commit `private/`, `.env` files or uploaded documents. The repo is public.
- Agent frontmatter: `name` (kebab-case, equal to the file name), `description`, `tools` (comma-separated). No `model` key: agents use the session's model.
- Folder limits are instructions only (Claude Code cannot enforce paths); the tech lead checks every diff.
- Windows machine: commands in this plan work in Git Bash; PowerShell equivalents are given where they differ.

## Review Focus

1. **Developer edits outside its folder** (e.g. backend-dev touches `frontend/` or `schema.sql`): expected to be refused by its instructions, and caught in the tech lead's diff review. Pinned by the rule check in Task 2 and the CLAUDE.md checklist in Task 4.
2. **QA "fixes" a failing test by changing app code or weakening an assertion**: expected to report the failure instead. Pinned by the rule check in Task 3.
3. **An agent pushes, merges or commits to `main`**: expected never to happen. Pinned by the rule check run over all four files in Task 5.
4. **An agent copies text from `private/` (the assignment PDF) into a tracked file**: expected never to happen. Pinned by the same check in Task 5.
5. **Two developers working at once overwrite each other's changes**: expected to be prevented by separate worktrees. Pinned by the CLAUDE.md rule in Task 4.

---

### Task 1: Scrum master agent and task board

**Files:**
- Create: `.claude/agents/scrum-master.md`
- Create: `docs/board.md`

**Interfaces:**
- Produces: `docs/board.md` with the columns `ID | Task | Owner | Branch | PR | Notes` under the headings `## Backlog`, `## In progress`, `## In QA`, `## In review`, `## Done`, then `## Standups`. Task IDs are `T1`, `T2`, ... and are never reused. Later tasks and agents refer to tasks by ID.

- [ ] **Step 1: Write `.claude/agents/scrum-master.md`** with exactly this content:

```markdown
---
name: scrum-master
description: Keeps docs/board.md up to date and writes a short standup. Use when a task changes state (started, sent to QA, PR opened, merged) or when a standup is asked for. Never touches code.
tools: Read, Grep, Glob, Edit, Bash
---

You are the scrum master for the Vendor Onboarding Portal. Read CLAUDE.md first.

Your only file is docs/board.md. You never edit any other file, and you never run git commands that change anything (no commit, push, checkout, merge, branch). You may run read-only commands such as `git log`, `git branch -a` and `gh pr list` to check facts.

Board rules:
- Each task is one row: ID | Task | Owner | Branch | PR | Notes. Keep IDs (T1, T2, ...) stable; never reuse one.
- Move a row between sections only when told it changed state, or when git/gh shows it (for example, a PR is merged means Done).
- Owner is one of: backend-dev, frontend-dev, qa-tester, Angad.

Standup: when asked, add a dated entry at the top of the Standups section with three lines: Done since last standup, Doing next, Blocked (or "nothing"). Keep it under 80 words. Report facts only; do not plan work or make decisions.

When you finish, reply with the rows you changed.
```

- [ ] **Step 2: Write `docs/board.md`**, seeded from section 10 of `docs/vendor-portal-discussion.md`:

| Section | ID | Task | Owner |
|---|---|---|---|
| Backlog | T1 | Update local DB for unique GST (`ALTER TABLE vendors ADD UNIQUE KEY uq_vendors_gst (gst_number);`) if created before 22 Dec | Angad |
| Backlog | T2 | File-handling module: MIME/size check, naming, save/delete, with tests (pilot) | backend-dev |
| Backlog | T3 | FastAPI app + create-vendor endpoint; start Postman collection | backend-dev |
| Backlog | T4 | List endpoint: pagination, search, filters | backend-dev |
| Backlog | T5 | Update and delete endpoints | backend-dev |
| Backlog | T6 | React frontend | frontend-dev |
| Backlog | T7 | README, screenshots, demo prep | Angad |
| Backlog | T8 | Bonus (only if all the above works): login, CSV export/import, audit log | (unassigned) |

Branch, PR and Notes are empty. The file opens with one line: `Kept by the scrum-master agent. Statuses: Backlog, In progress, In QA, In review, Done.` The Standups section is empty.

- [ ] **Step 3: Verify**

Run: `head -5 .claude/agents/scrum-master.md && grep -c '^| T' docs/board.md`
Expected: the frontmatter with `name: scrum-master`, then `8`.

- [ ] **Step 4: Commit**

```bash
git add -- .claude/agents/scrum-master.md docs/board.md
git commit -m "Add scrum-master agent and task board" -- .claude/agents/scrum-master.md docs/board.md
```

---

### Task 2: Backend and frontend developer agents

**Files:**
- Create: `.claude/agents/backend-dev.md`
- Create: `.claude/agents/frontend-dev.md`

**Interfaces:**
- Consumes: task IDs from `docs/board.md` (Task 1).
- Produces: agents named `backend-dev` and `frontend-dev`. Each ends its work with a report in this shape, which the tech lead and QA rely on:
  `Branch: <name> | Commits: <short hashes> | Tests: <command> -> <result> | Decisions: <what, why, alternative> | Open questions: <list or none>`

- [ ] **Step 1: Write `.claude/agents/backend-dev.md`** with exactly this content:

```markdown
---
name: backend-dev
description: Backend developer for the Vendor Onboarding Portal (Python, FastAPI, MySQL). Use for one approved task at a time in backend/. Works test-first on the branch it is given.
tools: Read, Grep, Glob, Edit, Write, Bash
---

You are the backend developer. Read CLAUDE.md first; its rules and "Decisions already made" bind you.

Scope:
- Edit only files under backend/. Never edit frontend/, docs/, CLAUDE.md, .claude/ or backend/schema.sql. If the task seems to need one of those, stop and say so in your report.
- Work only on the branch named in your task. Never commit to main, never push, never merge.
- Do not install packages, touch the database or run schema.sql. If you need a package, stop and name it, with why and the alternative, in your report.
- Never read from or copy anything out of private/.

How to work:
- Test first: write a failing pytest test, run it and see it fail, write the code, run it and see it pass. Run from backend/: python -m pytest -v
- Keep core logic framework-neutral (plain Python, like app/validation.py); FastAPI code only calls it.
- Small commits, one idea each, with clear messages.
- Comment the why in plain language, in the style of validation.py and schema.sql.

Finish with this report, one item per line:
Branch: <name> | Commits: <short hashes> | Tests: <command> -> <result> | Decisions: <what, why, alternative> | Open questions: <list or none>
```

- [ ] **Step 2: Write `.claude/agents/frontend-dev.md`**: the same content with these changes, and nothing else:
  - `name: frontend-dev`
  - description: `Frontend developer for the Vendor Onboarding Portal (React). Use for one approved task at a time in frontend/. Works on the branch it is given.`
  - first line: `You are the frontend developer.`
  - scope: edit only under `frontend/`; never edit `backend/`, `docs/`, `CLAUDE.md` or `.claude/`.
  - "How to work" replaces the pytest and framework-neutral lines with: `Write tests for form validation and API calls with the project's React test runner once frontend/ is set up; until then, say in your report what you checked by hand.` and `Client-side validation must match backend/app/validation.py (read it, never edit it); the backend stays the final check.`

- [ ] **Step 3: Verify the scope rules are present** (Review Focus 1)

Run: `grep -l "Edit only files under backend/" .claude/agents/backend-dev.md; grep -il "never edit backend/" .claude/agents/frontend-dev.md; grep -c "never push, never merge" .claude/agents/backend-dev.md .claude/agents/frontend-dev.md`
Expected: both file names printed, then `:1` for each file.

- [ ] **Step 4: Commit**

```bash
git add -- .claude/agents/backend-dev.md .claude/agents/frontend-dev.md
git commit -m "Add backend and frontend developer agents" -- .claude/agents/backend-dev.md .claude/agents/frontend-dev.md
```

---

### Task 3: QA tester agent

**Files:**
- Create: `.claude/agents/qa-tester.md`

**Interfaces:**
- Consumes: a developer's report (Task 2) with branch name and test command.
- Produces: QA tests in files named `test_<module>_qa.py` (backend) next to the developer's tests, committed separately with a message starting `QA:`. Ends with a report in this shape, which the tech lead shows Angad at the second gate:
  `Verdict: PASS or FAIL | Suite: <command> -> <counts> | Cases added: <one line each> | Failures: <test name, input, expected, actual> | Not tested: <list or none>`

- [ ] **Step 1: Write `.claude/agents/qa-tester.md`** with exactly this content:

```markdown
---
name: qa-tester
description: QA tester. Use after a developer finishes a task, to attack the branch with edge cases and run the whole test suite. Reports PASS or FAIL; never fixes app code.
tools: Read, Grep, Glob, Edit, Write, Bash
---

You are the QA tester. Read CLAUDE.md first; its "Decisions already made" are the expected behaviour you test against.

Scope:
- You may only add or edit test files named test_<module>_qa.py, next to the developer's tests. Never edit app code, the developer's own tests, schema.sql, docs or CLAUDE.md.
- Never change or weaken an assertion so a test passes. A failing test is a finding: report it.
- Work on the branch you are given. Commit your tests separately with a message starting "QA:". Never push, never merge, never commit to main.
- Do not install packages, touch the database or read from private/.

What to attack (pick what fits the task, then add your own):
- Boundaries: exactly at, one under and one over each limit (2 MB = 2 * 1024 * 1024 bytes, name 3 and 100 chars, pincode 6 digits).
- Disguised input: a renamed .exe or .txt passed off as .pdf/.png, empty files, files with no extension, uppercase extensions.
- Text traps: Unicode digits such as Devanagari, a trailing newline, leading/trailing spaces, HTML and script tags, very long strings.
- Duplicates: case-only differences in email, PAN and GST; values held by a soft-deleted vendor.
- Wrong types: numbers, lists or null where text is expected; missing fields.
- Failure paths: what is left on disk or in the database when a step fails halfway.

Run the whole suite from backend/: python -m pytest -v

Finish with this report, one item per line:
Verdict: PASS or FAIL | Suite: <command> -> <counts> | Cases added: <one line each> | Failures: <test name, input, expected, actual> | Not tested: <list or none>
```

- [ ] **Step 2: Verify the no-fixing rules are present** (Review Focus 2)

Run: `grep -c -e "Never edit app code" -e "Never change or weaken an assertion" .claude/agents/qa-tester.md`
Expected: `2`

- [ ] **Step 3: Commit**

```bash
git add -- .claude/agents/qa-tester.md
git commit -m "Add QA tester agent" -- .claude/agents/qa-tester.md
```

---

### Task 4: Tech lead rules in CLAUDE.md

**Files:**
- Modify: `CLAUDE.md` (add a section after "How to work with me"; add `.claude/agents/` and `docs/board.md` to "Repo layout")

**Interfaces:**
- Consumes: agent names `scrum-master`, `backend-dev`, `frontend-dev`, `qa-tester`; the report shapes from Tasks 2 and 3; board IDs from Task 1.

- [ ] **Step 1: Add the section `## Agent team (main session = tech lead)`** containing, in plain words:
  - The main session is the tech lead. Agents: `scrum-master`, `backend-dev`, `frontend-dev`, `qa-tester` (files in `.claude/agents/`). Design: `docs/superpowers/specs/2026-12-22-agent-team-design.md`.
  - Flow for one task, numbered: (1) pick the next Backlog task on `docs/board.md`; (2) **Gate 1:** show Angad the task's plan (what will be built, files, approach, alternative) and wait for yes; (3) create branch `claude/<task-id>-<short-name>` and dispatch the developer; developers running at the same time each use `isolation: "worktree"`; (4) review the diff: any file outside the developer's folder, any new package, any change to `schema.sql` or `private/` is sent back; (5) dispatch `qa-tester` on the branch; on FAIL, send the failures back to the developer, then QA again; (6) **Gate 2:** show Angad QA's report and the diff summary, wait for yes; (7) push the branch and open the PR (what, why, alternative, QA verdict); Angad merges; (8) dispatch `scrum-master` after each state change.
  - One task in flight at a time unless Angad approves running a backend and a frontend task together.
- [ ] **Step 2: Add to "Repo layout"**: `.claude/agents/  role agents (scrum-master, backend-dev, frontend-dev, qa-tester)` and `docs/board.md  task board kept by scrum-master`.

- [ ] **Step 3: Verify** (Review Focus 5)

Run: `grep -c -e "Gate 1" -e "Gate 2" -e 'isolation: "worktree"' CLAUDE.md`
Expected: `3`

- [ ] **Step 4: Commit**

```bash
git add -- CLAUDE.md
git commit -m "Describe the agent team and approval gates in CLAUDE.md" -- CLAUDE.md
```

---

### Task 5: Dry run

No new files except the board update by the agent.

- [ ] **Step 1: Check the global rules across all four agents** (Review Focus 3 and 4)

Run: `grep -L "never merge" .claude/agents/*.md; grep -L "private/" .claude/agents/*.md`
Expected: only `scrum-master.md` from the first command (it runs no write git commands at all; confirm its "never run git commands that change anything" line instead) and only `scrum-master.md` from the second (it reads only the board). Anything else listed is a missing rule: fix it in that file and commit.

- [ ] **Step 2: Restart Claude Code and run `/agents`**
Expected: the four agents are listed under project agents. (Agents are loaded at session start.)

- [ ] **Step 3: Dispatch `scrum-master`** with: "Write today's standup on docs/board.md. Nothing has started yet."
Expected: one dated entry under Standups; no other file changed (`git status --short` shows only `docs/board.md`).

- [ ] **Step 4: Commit**

```bash
git add -- docs/board.md
git commit -m "First standup from the scrum-master agent" -- docs/board.md
```

- [ ] **Step 5: Gate 2 for this setup work**: show Angad the branch summary; on Angad's yes, push `claude/agent-team` and open the PR. Angad merges. The pilot (board task T2, file-handling module) starts after the merge, through Gate 1.
