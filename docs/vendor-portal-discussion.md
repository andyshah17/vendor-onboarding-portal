# Vendor Onboarding Portal: project discussion and decisions

**Covers:** 21 to 23 December 2026 (project days 1 to 3)
**Repo:** https://github.com/andyshah17/vendor-onboarding-portal (public)

This is an organized record of the project discussion: what we built, what was decided and why, what changed along the way, and what is left. Where a decision was later reversed, the main sections give only the current rule, and [section 8](#8-decisions-that-changed) lists the change.

## 1. Where things stand

- **Every required feature is built and merged** (PRs 1 to 18): create, list with search and filters, detail with document view and download, edit, and soft delete with a confirmation.
- Validation runs in the browser and again on the server. About 1,300 backend tests and 2,400 frontend tests pass.
- The ER diagram, flowchart and Postman collection (all six endpoints) are done.
- **Left:** screenshots, the demo, and the bonus features (planned for 24 December).
- The mentor has answered every question put to them, so nothing is waiting on the mentor.

## 2. What we are building

A web app that replaces collecting vendor details over email. An admin can:

- **Create** a vendor, uploading their documents with the form.
- **Read** a paginated vendor list with search and filters, and a detail page with viewable and downloadable documents.
- **Update** a vendor's details, swapping in new documents or adding missing ones.
- **Delete** a vendor (a soft delete) after a confirmation.

All input is validated before it is saved. The time allowed is 5 to 7 working days, starting 21 December.

**Deliverables:** a Git repo with regular commits, a README with setup steps and screenshots, a schema or ER diagram, a Postman collection, and a 5 to 10 minute demo.

**Bonus, only after the core works:** admin login, CSV/Excel export, CSV import with a failed-rows report, and an audit log.

## 3. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Database | MySQL 8.0.16 or newer | Recommended by the mentor. Older versions ignore CHECK constraints. |
| Backend | Python with FastAPI, PyMySQL with plain SQL | Approved by the mentor. Plain SQL keeps every query visible. |
| Frontend | React 19 with Vite, plain JavaScript and plain CSS, React Router | Builds on existing React experience. No TypeScript and no UI library (decided 22–23 December), so every line stays readable. |

**Alternatives considered:** Node.js with Express, Django, Flask, Laravel and Spring Boot.

Django was the closest alternative and would probably be faster, because forms, uploads and login are built in. FastAPI was chosen because it uses existing Python and React skills and makes us write the validation and file handling ourselves, which is the main learning goal. It also gives us a real API for the Postman collection.

**The cost:** two apps to run, cross-origin (CORS) setup, and validation written on both the client and the server.

## 4. Mentor's answers (22 December)

| Question | Answer |
|---|---|
| Is FastAPI fine for the backend? | Yes. |
| Should GST numbers be unique? | They can be. See the note below. |
| Is category required? | Yes, as a dropdown. |
| Should deleting a vendor remove their files? | No. Mark the vendor as deleted and keep everything. Remove an old file only when an edit replaces it. |
| Should the repo be public or private? | Public is fine. |
| Are the address (255) and city (100) length limits fine? | Yes. |

**How we read the GST answer:** no two vendors can share a GST number, any number of vendors can leave it empty, and a deleted vendor's number stays blocked.

> **This differs from the assignment.** The assignment asks for files to be removed when a vendor is deleted. We follow the mentor's answer. The kept files are not orphans, because their document rows still point to them.

## 5. Current rules

### Fields

Input is cleaned first and validated second, so ` abcde1234f ` is accepted as `ABCDE1234F`. Cleaning strips HTML tags, trims spaces, and uppercases PAN and GST.

| Field | Rule |
|---|---|
| Vendor name | Required, 3 to 100 characters |
| Email | Required, valid format, unique regardless of case |
| Phone | Required. Spaces and one leading `+91` are removed, then exactly 10 digits starting with 6 to 9 |
| PAN | Required, format `ABCDE1234F`, unique |
| GST number | Optional, 15-character GSTIN format, unique |
| Category | Required: IT, Logistics, Manufacturing or Services |
| Address, city | Required, up to 255 and 100 characters |
| Pincode | Required, 6 digits, cannot start with 0 |
| Status | Active or Inactive, Active by default |

Details that are easy to miss:

- Dashes in a phone number are rejected, not removed. So are a leading `0` and `91` without the `+`.
- Category and status match in any case and are saved in the official spelling (`it` becomes `IT`).
- Email is checked with our own regex, not a library.
- Values that are not text, such as a phone number sent as a JSON number, are rejected.
- An empty GST number is saved as `NULL`.
- We do not check that the PAN inside a GSTIN matches the vendor's PAN, and we do not verify the GSTIN checksum.
- An edit must send every field. Partial updates are not supported.
- The browser runs a copy of these rules (`frontend/src/validation.js`) with the same messages. One accepted exception: for crafted text with rare Unicode letters inside a `<script>` tag, the browser may clean it differently. The server is the final check.

### Documents

- **PAN card:** required.
- **GST certificate:** required only when a GST number is entered. A certificate uploaded without a GST number is rejected.
- **Cancelled cheque:** optional.
- One file per document type per vendor. Uploading the same type again replaces the old file.
- PDF, JPG or PNG only, checked by the file's actual contents rather than its extension. Maximum 2 MB.
- Files are renamed to `vendorId_docType_timestamp.ext`. They are stored in an uploads folder, and the database keeps only the relative path.

### Editing

- A **changed PAN number** needs a new PAN card in the same save. Unchanged (only case or spaces differ): the card on file counts.
- A **new or changed GST number** needs a new GST certificate. The same number: the certificate on file counts.
- **Clearing the GST number** deletes the GST certificate (row and file). The edit page warns about this under the GST field.
- Duplicates are checked against other vendors only, deleted ones included.
- After a save, the page shows "Vendor updated." once.

### Deleting and removing files

- Deleting a vendor sets `is_deleted` and `deleted_at`. The vendor row, document rows and files all stay.
- A confirmation panel says so before anything happens. After the delete, the app shows the vendor list with "Vendor deleted.", and Back skips the deleted vendor's page.
- A deleted vendor disappears from the app, and their documents are no longer served.
- A deleted vendor's email, PAN and GST number cannot be used by a new vendor.
- Files are removed only by an edit: when an edit swaps in a new document, or when the GST number is cleared.

### Vendor list

- 10 vendors per page, newest first.
- Search by name or email ("contains"). It ignores case and accents, so `cafe` finds "Café". `%`, `_` and `\` are matched as plain characters.
- Filter by category and status. The search, filters and page live in the address bar, so Back, refresh and shared links show the same list.

## 6. Design

### Database

There are two tables. One vendor can have up to three documents.

- **`vendors`** holds the fields above, the soft-delete columns, and created and updated times set by MySQL.
- **`documents`** holds the vendor id, document type, file path and upload time.

`CHECK` constraints repeat the main format rules as a safety net behind the backend. See the [ER diagram](er-diagram.md) and [`schema.sql`](../backend/schema.sql).

### How requests work

1. **Create:** the vendor is inserted inside a transaction before the files are saved, because the filename needs the vendor's id. If anything fails, the transaction rolls back and the new files are deleted.
2. **Update:** an old file is deleted only after the database commit, so a failed save never loses the original. The vendor row is locked during the edit, and the saved vendor is read back before the commit, so a successful save always answers with what was saved.
3. **Busy database:** create and edit retry once if MySQL reports a deadlock or a lock timeout.
4. **Duplicates:** the backend checks first so it can show a friendly field error. The database's unique indexes are the final guard if two requests arrive together, and they give the same field error.
5. **Viewing files:** documents are served through the server by document id, never by file path. The browser is told not to guess the file type.
6. **Errors:** a 422 is always `{"errors": {field: message}}`, so the form shows each message next to its field. A 404 is `{"error": message}`.

### Rules only the backend can enforce

The database cannot check these, so the API code enforces them:

- Every vendor has a PAN card document.
- A GST number requires a GST certificate.
- File type and size limits.
- Removing old files after an edit.
- Refusing to serve a deleted vendor's documents.

## 7. Work so far

| PR | What it added | Merged |
|---|---|---|
| (first commit) | Folder structure, README outline, `.gitignore` | 21 Dec |
| [1](https://github.com/andyshah17/vendor-onboarding-portal/pull/1) | MySQL schema | 21 Dec |
| [2](https://github.com/andyshah17/vendor-onboarding-portal/pull/2) | Validation module and its tests | 21 Dec |
| [3](https://github.com/andyshah17/vendor-onboarding-portal/pull/3) | ER diagram | 21 Dec |
| [4](https://github.com/andyshah17/vendor-onboarding-portal/pull/4) | `CLAUDE.md`, the project context file for Claude Code | 21 Dec |
| [5](https://github.com/andyshah17/vendor-onboarding-portal/pull/5) | Mentor's answers and the flowchart | 22 Dec |
| [6](https://github.com/andyshah17/vendor-onboarding-portal/pull/6) | Unique GST number, and the new delete rule in the schema notes | 22 Dec |
| [7](https://github.com/andyshah17/vendor-onboarding-portal/pull/7) | The agent team: role agents, task board, tech-lead rules | 22 Dec |
| [8](https://github.com/andyshah17/vendor-onboarding-portal/pull/8) | File handling: type and size checks, naming, saving, deleting | 22 Dec |
| [9](https://github.com/andyshah17/vendor-onboarding-portal/pull/9) | FastAPI app and the create endpoint | 22 Dec |
| [10](https://github.com/andyshah17/vendor-onboarding-portal/pull/10) | List, detail and document endpoints | 22 Dec |
| [11](https://github.com/andyshah17/vendor-onboarding-portal/pull/11) | Edit and soft-delete endpoints | 22 Dec |
| [12](https://github.com/andyshah17/vendor-onboarding-portal/pull/12) | React setup and the vendor list page | 22 Dec |
| [13](https://github.com/andyshah17/vendor-onboarding-portal/pull/13) | Create-vendor form | 23 Dec |
| [14](https://github.com/andyshah17/vendor-onboarding-portal/pull/14) | Code standards: plain, readable code, no TypeScript | 23 Dec |
| [15](https://github.com/andyshah17/vendor-onboarding-portal/pull/15) | Vendor detail page | 23 Dec |
| [16](https://github.com/andyshah17/vendor-onboarding-portal/pull/16) | Simpler HTML matcher in the browser validation | 23 Dec |
| [17](https://github.com/andyshah17/vendor-onboarding-portal/pull/17) | Edit-vendor form | 23 Dec |
| [18](https://github.com/andyshah17/vendor-onboarding-portal/pull/18) | Delete with a confirmation panel | 23 Dec |

**How the work was done.** The code and documents were written with Claude Code, set up as a team: a tech lead plans each task and reviews the code, a backend and a frontend developer each build on their own branch, a QA tester attacks the work with edge cases, and a scrum master keeps [`board.md`](board.md). Every task passed two approval gates: Angad approved the plan, then QA's report. Angad made the project decisions and merged every PR.

**Testing**

- Backend: about 1,300 pytest tests. The ones that need MySQL run against a separate `vendor_portal_test` database and never touch real data.
- Frontend: about 2,400 Vitest tests. The server is faked, so no backend is needed.
- QA compared the browser's validation with the server's Python code on thousands of inputs, including every Unicode character, so the two give the same answer.

**Problems QA found and we fixed (examples)**

- Windows file names like `NUL` or `C:x.pdf` could slip through the file check.
- A page number thousands of digits long crashed the list endpoint (Python's limit on converting huge numbers).
- Two edits at the same moment could deadlock in MySQL and fail with a 500. Fixed by changing how rows are locked, and by retrying once.
- In the list page, typing a search and pressing Back quickly could show the wrong results. The search box was rebuilt.
- An address like `/vendors/..` made the page request the server's root address.
- Rare Unicode letters made the browser's HTML stripping disagree with the server's.

## 8. Decisions that changed

| Topic | First decision | Current rule |
|---|---|---|
| Files of a deleted vendor | Delete them permanently, with a warning in the dialog | Keep them, no warning needed (mentor) |
| GST number | Not unique, because the assignment does not ask for it | Unique, but optional (mentor) |
| Spaces in a phone number | Reject the number | Remove the spaces, then check |
| Browser copy of the HTML check | Match Python exactly, even for rare Unicode letters | One plain pattern; rare crafted input is left to the server (Angad, 23 Dec, for readability) |
| Edit and delete in the frontend | One task | Two tasks and two PRs, to keep each review small |

## 9. Known limits and risks

- **Stray files are still possible.** The disk and database cannot change in one step, so a crash at the wrong moment can leave a file behind. A cleanup script could close this gap, but it is optional.
- **Kept files are never cleaned up.** That is fine at this scale. A real system would need a rule for how long to keep a deleted vendor's documents.
- **Two busy-database errors in a row still give a 500.** Create and edit retry once; a second deadlock is rare.
- **MySQL strict mode must be on.** It is on by default. Without it, MySQL stores an invalid category or status as an empty value instead of rejecting it.
- **Removing HTML tags is not full protection.** React escapes every value it displays, which is the real guard.
- **Search will slow down on very large tables,** because a "contains" search cannot use an index.
- **The ER diagram can mislead.** It marks `vendor_id` and `doc_type` as unique separately, but they are unique only as a pair. The diagram tool cannot draw that.
- **Some documents are synced by hand.** A schema change also means updating the ER diagram, flowchart and both copies of the validation rules.
- **There is no login yet.** Anyone who can reach the app can change vendors. Admin login is a bonus feature.

## 10. What is next

1. Take the screenshots for the README (shot list in [`demo-script.md`](demo-script.md)).
2. Prepare and record the 5 to 10 minute demo ([`demo-script.md`](demo-script.md)).
3. Bonus features on 24 December, only because all of the above works: CSV/Excel export, CSV import with a failed-rows report, admin login, audit log.

## 11. Running the app

The setup steps (database, the app's MySQL login, backend, frontend and tests) are in the [README](../README.md#setup).

**A local database created before PR 6** needs one command to get the unique GST number. Run it instead of reloading the schema; it keeps your data:

```sql
USE vendor_portal;
ALTER TABLE vendors ADD UNIQUE KEY uq_vendors_gst (gst_number);
```

Error 1062 means two vendors already share a GST number. Nothing is changed. Fix the duplicate and run it again.

## 12. Working agreements

- Work on a branch and make small, regular commits.
- Open a pull request for every change. Angad reviews and merges. Nobody pushes directly to `main`.
- Agree before building, connecting or deleting anything.
- Code stays plain and readable: Angad must be able to open any file, understand it and change it.
- Do not commit the assignment PDF, passwords, `.env` files or uploaded vendor documents. The repo is public.
- Raise new questions with the mentor rather than assuming an answer.
