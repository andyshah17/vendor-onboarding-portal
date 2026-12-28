# Demo script (5 to 10 minutes)

A walkthrough of the Vendor Onboarding Portal: what to click, in what order, and what to say. Times are a guide; the whole run is about 9 minutes.

## Before you start

1. Start the backend and the frontend (see the [README](../README.md#setup)) and open http://localhost:5173. Sign in with your admin before the demo starts (step 8 shows signing out and in again).
2. Have three small files ready (each under 2 MB): a PDF, a JPG or PNG, and a text file renamed to `fake.pdf` (to show the real type check).
3. Have about 12 vendors in the list, so the list shows two pages. Add them through the app beforehand, with a mix of categories and statuses, and one name with an accent, such as "Café Supplies".
4. Use made-up details. A deleted vendor's email, PAN and GST number stay taken, so keep a few spare ones, such as PAN `ZZZZZ9999Z` and email `demo@example.com`.
5. For the Edit step, pick a vendor that has a GST number and all three documents (PAN card, GST certificate, cancelled cheque).

## 1. The problem (30 seconds)

Say: vendors used to send their details and documents by email, which is slow and full of mistakes. This app gives an admin one place to register vendors, store their documents, find them again, and keep them up to date, with every value checked before it is saved.

## 2. The vendor list (1 minute)

1. Show the list: 10 per page, newest first, with page links at the bottom.
2. Type `cafe` in the search box. "Café Supplies" appears. Say: the search ignores case and accents.
3. Pick a category and a status. Point out the address bar: the search, filters and page are in the URL, so refresh, Back and a shared link all show the same list.

## 3. Creating a vendor, and validation (2 minutes)

1. Click **Add vendor** and press **Save** on the empty form. Every required field shows its own error, and the cursor jumps to the first one.
2. Show a few rules:
   - Phone `98765-43210`: dashes are rejected. `+91 98765 43210` is accepted: spaces and the `+91` are removed.
   - PAN `abcde1234f` is accepted and saved as `ABCDE1234F`.
   - Type a GST number: the GST certificate becomes required (a `*` appears).
3. Fill every field with valid values, choose `fake.pdf` as the PAN card and save. The browser lets it through, but the server checks the file's real contents and rejects it, with the error next to the field. Say: the browser checks are for speed, the server checks are for safety, because the browser can be bypassed.
4. Use an email that is already taken: the server says so next to the Email field.
5. Fix everything, choose a real PDF and save. The vendor's page opens with "Vendor created."

## 4. The vendor page and documents (1 minute)

1. Show all the details and the Documents table.
2. Click **View**: the file opens in a new tab. Click **Download**: it is saved. Say: files are renamed to `vendorId_docType_timestamp`, stored on disk, and served by document id, never by their path.

## 5. Editing (1.5 minutes)

1. Click **Edit**. The form is filled in, and each document shows what is on file.
2. Change the PAN number and save: a new PAN card copy is now required. Change it back.
3. Clear the GST number: an amber note says the GST certificate on file will be deleted. Say: that is the one edit that removes a file, along with replacing a document. **Type the GST number back in** (the note disappears), so the next save does not delete the certificate.
4. Replace the cancelled cheque with a new file and save. "Vendor updated." appears.

## 6. Deleting (1 minute)

1. Click **Delete**. The confirmation panel says the vendor will leave the list and its documents are kept. Focus starts on **Cancel**, so pressing Enter by mistake is safe.
2. Confirm. The list shows "Vendor deleted." and the vendor is gone. Press Back: it skips the deleted vendor's page.
3. Try to add a new vendor with the deleted vendor's email: it is still blocked.

**Be ready to explain:** the assignment says to remove files when a vendor is deleted. The mentor decided otherwise: a delete only marks the vendor as deleted (`is_deleted` and `deleted_at`), and keeps the record and its files. Files are removed only when an edit replaces them.

## 7. How it is built (1.5 minutes)

1. **Database:** show the [ER diagram](er-diagram.md). `vendors` and `documents`: one vendor to many documents, at most one of each type. Plus `audit_log`, `admins` and `sessions` for the bonus features. `CHECK` constraints and unique keys back up the code.
2. **API:** open http://localhost:8000/docs or the Postman collection. Eleven endpoints, and one error shape for field errors, so the form can show each message next to its field.
3. **Tests:** about 1,700 backend and 2,800 frontend tests. The browser's copy of the validation was checked against the server's Python code.
4. **Process:** a team of Claude Code agents (tech lead, backend and frontend developers, QA tester, scrum master). Every task had an approved plan, a QA round and a pull request that Angad reviewed and merged. Show [`board.md`](board.md) and the list of pull requests on GitHub.

## 8. Bonus features (1 minute)

1. **Export:** on the list, with a search or filter on, click **Export CSV**. Open the file in Excel: it has exactly the vendors shown.
2. **Audit log:** open **Audit log** in the header. The edit from step 5 is there, with your username, the time, and each changed field as old → new. Say: the row is written in the same transaction as the change, so the log can't miss one.
3. **Log out:** click **Log out**. The login page opens; any page you try now sends you back to it, and the API answers "Please sign in." Sign in again: the vendor list opens. (If a session runs out in the middle of work, signing in returns you to the page you were on.) Say: passwords are stored only as scrypt hashes, and the session lives in a table, so logging out really ends it.

## Likely questions

| Question | Short answer |
|---|---|
| Why keep a deleted vendor's files? | The mentor decided it: a delete only marks the vendor as deleted, so the record and its documents stay complete. |
| Why can't a deleted vendor's email be reused? | A design decision: the unique keys cover deleted rows too, so the same email, PAN or GST number can never belong to two vendor records. |
| Why check on both sides? | The browser gives quick feedback; the server is the real guard, because anyone can send a request without the browser. |
| What if two people save at once? | The database's unique keys are the final guard, and a clash gives the same field error. Create and edit retry once if MySQL reports a deadlock. |
| Why FastAPI and not Django? | It makes us write validation and file handling by hand, which was the learning goal, and gives a real API for Postman. |
| What would you add next? | CSV import (waiting on a decision about PAN card files), and a lock-out after many wrong passwords. |
| How is an admin created? | Only from the command line, with `python -m app.create_admin`. There is no sign-up page, so nobody can make themselves an admin. |

## Screenshot list for the README

Save each one in `docs/screenshots/` with exactly this name. The README already links to them. A browser window about 1280 pixels wide works well.

| File | What to show |
|---|---|
| `01-vendor-list.png` | The vendor list with about 10 vendors and the page links |
| `02-search-filter.png` | The list with a search typed and a category picked, so the address bar shows them |
| `03-create-errors.png` | The Add vendor form after pressing Save with a few bad values: errors next to the fields and the summary at the top |
| `04-vendor-detail.png` | A vendor's page with all three documents listed |
| `05-edit-gst-note.png` | The edit page with the GST number cleared, showing the amber note |
| `06-delete-confirm.png` | The vendor page with the delete confirmation panel open |
| `07-vendor-deleted.png` | The list just after a delete, showing "Vendor deleted." |
