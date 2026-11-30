# Exam question import with preview — design

Date: 2026-11-30
Branch target: `staging/sa11-20261126` only

## Intent and why

Teachers and admins currently enter every question by hand in `/admin/exams`. The user wants them to be able to upload a PDF or Word file, get the questions extracted into the app, review/correct the extraction, and save the questions into an exam. Auto-grading already exists: after a student finishes an exam, the server marks the answers and records the score. The goal is to remove the manual typing step without weakening answer-key protection or changing how exams are graded.

## Goals

- Add a guided “Import from file” flow in the admin exam screen.
- Accept PDF and DOCX uploads using the existing admin raw-upload pattern.
- Offer teacher-selectable templates for `MCQ`, `TRUE_FALSE`, `MULTIPLE_SELECT`, and `SHORT_ANSWER`.
- Show parsed questions in an editable review table before anything is saved.
- Save reviewed questions into the existing `Question` and `AnswerOption` tables.
- Keep the existing server-side grading and first-attempt score-disclosure rules unchanged.
- Deploy and test on Staging only; push normally to the Staging branch.

## Non-goals

- OCR for scanned images or handwriting.
- Perfect extraction from arbitrary, unstructured documents.
- A reusable question bank, cross-exam question reuse, or new schema tables.
- New question types or changes to the grading algorithm.
- Any Production inspection, deployment, migration, or secret access.
- OCR for scanned PDFs or handwriting is excluded from the first Staging test. Production OCR support is deferred to the owner's final decision.

## Anti-goals

- Silently saving a wrong answer key because a parser guessed poorly.
- Exposing correct answers to students before they submit.
- Adding a database migration when the existing models already fit.

## Constraints

- Staging only: no Production project, database, branch, or environment access.
- No Neon branch recreation/reset/delete, no force-push, no push to `main`, no `.env.staging` commit or upload.
- Normal push to `staging/sa11-20261126` is approved for testing.
- Ask before installing packages or creating accounts.
- Use exact provider URLs and exact CORS origins; do not invent hostnames.
- Preserve the temporary Staging demo mode and one-device suspension; Production delivery must restore `DEMO_MODE=false`, one-device sessions on, and no staging override.

## Approaches considered

1. **Guided import with preview (selected)** — upload, choose a template, review and fix parsed rows, then save. Safest for exam correctness; no schema change; reuses existing grading.
2. **Strict template only** — accept only a fixed downloaded format. More predictable but forces teachers to reformat documents.
3. **Direct save on upload** — fastest but can silently persist wrong questions or answer keys; rejected.

## Decisions (builder calls already made)

- **No schema migration.** Parsing happens in memory; preview is returned as JSON; only reviewed questions are written through the existing question model.
- **Two API steps:**
  - `POST /api/admin/exams/:id/questions/import/preview` — validate and parse the file, return review rows and warnings, write nothing.
  - `POST /api/admin/exams/:id/questions/import/commit` — validate the reviewed rows and create all questions/options in one transaction.
- **Upload handling:** reuse the existing raw-body + `X-File-Name` admin upload pattern, not a new multipart stack. Enforce `config.maxUploadBytes`, `%PDF-` magic for PDF, and ZIP/DOCX signature for DOCX. Store nothing unless the teacher commits questions.
- **Packages:** add a PDF text extractor (`pdf-parse`) and a DOCX text extractor (`mammoth`) to the API package. Owner approval has been given; install only when implementation begins. No AI service, API key, or account is needed.
- **Template syntax:** deterministic and visible in the UI. Lines starting `Q:` or `1.` begin a question; `[MCQ]`, `[TF]`, `[MS]`, `[SA]` may override the selected type. `A)`, `B)`, … are options; a trailing `*` marks a correct option. `A: answer1 | answer2` is used for Short Answer. `E:` is an optional explanation; `P:` is optional points (1–20).
- **True/False syntax:** `A: True` / `A: False` is an answer selector, not an option line. It produces exactly two student-facing Arabic options in fixed order: `صح` (`sortOrder: 0`) and `خطأ` (`sortOrder: 1`), confirmed by the owner. `True` marks `صح` correct; `False` marks `خطأ` correct. Accepted answer tokens are `True`/`true`, `ص`/`صحيح`/`صح`, `False`/`false`, `غ`/`غير صحيح`/`خطأ`. Explicit `A)`/`B)` option lines are not used for `TRUE_FALSE`; if present, the row gets a warning and the answer selector is required. Missing or unrecognized answer blocks commit.
- **Teacher template UI:** a type dropdown with a live syntax example and a downloadable `.txt` template that opens in Word. The type dropdown is the default for the file; per-question tags can override it.
- **Review gate:** no question is created unless it passes the same validation as the current admin question form. Invalid rows are shown inline and block commit.
- **Grading:** unchanged. Imported questions get `AnswerOption.isCorrect` or `Question.expectedAnswer`, and the existing `grading.ts` marks the attempt after submission.
- **UI style:** follow existing admin page styling; keep rows responsive/card-style on phones and avoid horizontal page overflow, consistent with the recent mobile fixes.

## How the teacher flow will look

```text
/admin/exams → open exam → [Import from file]

1. Question type: [MCQ ▾]   [Download template]
   Example:
   1. [MCQ] What is the capital of Egypt?
   A) Cairo*
   B) Giza
   C) Alexandria
   E: Cairo is the capital.

2. Choose file: [questions.docx]  [Preview]

3. Review rows (editable)
   ┌──────────────────────────────────────────────┐
   │ 1  MCQ  What is the capital of Egypt?       │
   │     ○ Cairo ● Correct   ○ Giza   ○ Alexandria│
   │     Points [1]   Explanation [Cairo is ...] │
   │     ⚠ none                                  │
   └──────────────────────────────────────────────┘
   [Remove] [Add row]

4. [Save 12 questions] → questions appear in exam detail
```

Student flow is unchanged: open exam → answer → submit → server grades → result shows score.

## Left to the builder

- Exact parser implementation and line-regex details, provided the syntax above is honored.
- Package versions and small adapter layer around the chosen PDF/DOCX libraries.
- Component structure inside `apps/web/src/pages/admin/Exams.tsx`.
- Inline warning/error copy in Arabic, matching the existing app language.
- Test details, provided coverage includes each template type, a malformed file, review-then-commit, and grading of imported questions.

## Verification before declaring done

- `npm test` passes, including new import/parser and grading tests.
- `npm run build` passes for API and web.
- Read-only check that no schema migration was added.
- Normal push to `staging/sa11-20261126`; verify live Staging import flow and that student submission still produces a score.
- Confirm no Production project, database, branch, or environment was touched.
