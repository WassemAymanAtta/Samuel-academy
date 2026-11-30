# Exam File Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Staging-only guided PDF/DOCX question import flow with teacher review, editable rows, and unchanged server-side grading.

**Architecture:** Text is extracted in memory from PDF/DOCX, parsed by deterministic line templates into review rows, then committed through the existing `Question`/`AnswerOption` model. No schema migration, AI service, multipart stack, answer-key disclosure change, or grading change.

**Tech Stack:** Express 4, TypeScript, Zod, Prisma, React, TanStack Query, Tailwind, `pdf-parse`, `mammoth`, Node test runner + Supertest, Playwright outside chat via installed Chrome.

**Spec:** `docs/superpowers/specs/2026-11-30-exam-file-import-design.md`

## Global Constraints

- Staging only: no Production project, database, branch, environment, secret, or deployment access.
- Branch: `staging/sa11-20261126`. Normal push only; no force-push and no push to `main`.
- Do not commit or upload `.env.staging`. Do not print secret values.
- Leave untracked `mcp-config-patch.jsonc` untouched.
- Owner approved installing `pdf-parse` and `mammoth`; install only when Task 3 begins. No other package install without approval.
- Do not add a database migration or change `grading.ts` / `examDisclosure.ts` semantics.
- No OCR for scanned PDFs or handwriting in the first Staging test; Production OCR support is deferred to the owner's final decision.
- Do not change temporary Staging demo mode/device-binding behavior except as already committed.
- Use exact URLs: web `https://samuel-academy-staging.vercel.app`, API `https://samuel-academy-staging-api.vercel.app`.
- Browser verification must use Playwright outside chat, not the in-app browser.
- Preserve the existing responsive/card-style UI and avoid horizontal page overflow.

## Review Focus

- Missing or ambiguous answer key: a row without a correct option, without `A:` for True/False or Short Answer, or with unrecognized True/False tokens must be flagged in preview and blocked on commit — covered in Tasks 2 and 4.
- Arabic True/False options: `A: True` must persist `صح` correct and `خطأ` incorrect; `A: False` must invert it — covered in Task 2.
- Invalid or oversized uploads: non-PDF/DOCX magic bytes and files over `config.maxUploadBytes` must return 400/413 and create nothing — covered in Task 3.
- Cross-exam writes: commit must use `:id` from the URL and ignore any client-supplied `examId` — covered in Task 4.
- Answer leakage and student grading: admin-only import routes must reject students, and existing first-attempt disclosure tests must still pass — covered in Tasks 3 and 6.

---

### Task 1: Shared question validation

**Files:**
- Create: `apps/api/src/lib/questionValidation.ts`
- Modify: `apps/api/src/routes/admin.ts:109-148`, `apps/api/src/routes/admin.ts:462`, `apps/api/src/routes/admin.ts:499`
- Test: `apps/api/tests/question-validation.test.ts`

**Interfaces:**
- Consumes: existing `zod` v3 schemas and `QuestionType` enum values from Prisma.
- Produces:
  - `optionSchema`
  - `questionTypes`
  - `questionSchema` with the exact current rules for admin question create/update.
  - `questionImportRowSchema`, the same shape as `questionSchema` without `examId`.
  - `type QuestionImportRow = z.infer<typeof questionImportRowSchema>`.

- [ ] **Step 1: Write the failing validation test**

Create `apps/api/tests/question-validation.test.ts`. Import `questionSchema` and `questionImportRowSchema` from `../src/lib/questionValidation`. Assert:
- `questionImportRowSchema.safeParse` accepts an MCQ row with two options and exactly one correct.
- It rejects a TRUE_FALSE row with more or fewer than two options.
- It rejects SHORT_ANSWER without `expectedAnswer`.
- `questionSchema.parse` still requires `examId`.

- [ ] **Step 2: Run test to verify it fails**

Run from `apps/api`: `npx cross-env NODE_ENV=test tsx --test tests/question-validation.test.ts`
Expected: FAIL because `src/lib/questionValidation.ts` does not exist.

- [ ] **Step 3: Create the shared validation module**

Move the current `optionSchema`, `questionTypes`, and `questionSchema` logic from `admin.ts` into `questionValidation.ts` unchanged. Define one shared refinement function and use it for both `questionSchema` and `questionImportRowSchema`. Keep exact Arabic messages and limits: prompt 3–1000, points 1–20, max 50 options, SHORT_ANSWER requires `expectedAnswer`, MCQ/TRUE_FALSE exactly one correct, TRUE_FALSE exactly two options.

- [ ] **Step 4: Point admin routes at the shared schemas**

In `admin.ts`, import `{ questionSchema }` from `../lib/questionValidation`, delete the local copies, and leave both `/questions` handlers unchanged otherwise.

- [ ] **Step 5: Run tests to verify the refactor**

Run: `npm test -w apps/api`
Expected: PASS with the new validation test and all existing tests.

- [ ] **Step 6: Commit**

```bash
git add apps/api/src/lib/questionValidation.ts apps/api/src/routes/admin.ts apps/api/tests/question-validation.test.ts
git commit -m "refactor(api): share exam question validation"
```

### Task 2: Deterministic parser and teacher templates

**Files:**
- Create: `apps/api/src/services/examImport.ts`
- Test: `apps/api/tests/exam-import.test.ts`

**Interfaces:**
- Consumes: `QuestionType` values and `QuestionImportRow` from Task 1.
- Produces:
  - `buildImportTemplate(type: QuestionType): string`
  - `parseExamImportText(text: string, defaultType: QuestionType): ExamImportPreview`
  - `type ExamImportIssue = { row: number; field: string; message: string }`
  - `type ExamImportPreview = { questions: QuestionImportRow[]; warnings: Array<{ row: number; message: string }>; issues: ExamImportIssue[] }`
  - `parseTrueFalseAnswer(value: string): 'صح' | 'خطأ' | null`

- [ ] **Step 1: Write the failing parser tests**

Create `apps/api/tests/exam-import.test.ts`. Assert exact parser output for:
- MCQ: `1. [MCQ] What is the capital of Egypt?`, `A) Cairo*`, `B) Giza`, `E: Cairo is the capital.`, `P: 2`.
- TRUE_FALSE: `2. [TF] The sky is blue.`, `A: True` → options `[{ text: 'صح', isCorrect: true, sortOrder: 0 }, { text: 'خطأ', isCorrect: false, sortOrder: 1 }]`; `A: False` inverts correctness.
- MULTIPLE_SELECT: two `*` options both correct.
- SHORT_ANSWER: `A: Cairo | القاهرة` → `expectedAnswer: 'Cairo | القاهرة'`.
- Default type from the dropdown when no `[TYPE]` tag is present.
- A file with no question start produces empty `questions` and a warning.
- Missing correct option produces an issue on that row.
- `buildImportTemplate('TRUE_FALSE')` contains `A: True` and the Arabic option hint.

- [ ] **Step 2: Run test to verify it fails**

Run from `apps/api`: `npx cross-env NODE_ENV=test tsx --test tests/exam-import.test.ts`
Expected: FAIL because `src/services/examImport.ts` does not exist.

- [ ] **Step 3: Implement the parser and templates**

Implement line-based parsing only:
- Start rows on `Q:` or `1.`/`1)`.
- Optional type tags: `[MCQ]`, `[TF]`, `[MS]`, `[SA]`; otherwise use `defaultType`.
- Option lines: `A)`, `B)`, …, optional trailing `*` means correct.
- `A:` is an answer selector for TRUE_FALSE and expected answer for SHORT_ANSWER. For MCQ/MULTIPLE_SELECT, `A:` adds a warning and does not set correctness.
- `E:` sets explanation; `P:` sets points 1–20. Out-of-range points become an issue.
- For TRUE_FALSE, ignore `A)`/`B)` lines with a warning and synthesize the two Arabic options.
- Validate every row with `questionImportRowSchema`; convert Zod issues to `ExamImportIssue`.
- `buildImportTemplate` returns a short Arabic-commented `.txt` example for each type.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx cross-env NODE_ENV=test tsx --test tests/exam-import.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/services/examImport.ts apps/api/tests/exam-import.test.ts
git commit -m "feat(api): parse exam import templates"
```

### Task 3: Document extraction, preview endpoint, and template download

**Files:**
- Create: `apps/api/src/services/documentText.ts`
- Modify: `apps/api/src/app.ts:85-100`, `apps/api/src/routes/admin.ts`
- Modify: `apps/api/package.json`
- Test: `apps/api/tests/exam-import-preview.test.ts`

**Interfaces:**
- Consumes: `parseExamImportText`, `buildImportTemplate`, `questionTypes` from Tasks 1–2.
- Produces:
  - `extractDocumentText(fileName: string, bytes: Buffer): Promise<string>`
  - `GET /api/admin/exams/:id/questions/import/template?type=MCQ|TRUE_FALSE|MULTIPLE_SELECT|SHORT_ANSWER` → `200 text/plain`
  - `POST /api/admin/exams/:id/questions/import/preview` → `{ questions, warnings, issues }`

- [ ] **Step 1: Write the failing endpoint tests**

Create `apps/api/tests/exam-import-preview.test.ts` with an admin fixture using `authHeaders(adminToken)` from `tests/helpers`. Assert:
- Student token gets 403 on preview and template routes.
- PDF magic bytes with one MCQ question text return 200 and one parsed question.
- A buffer not starting with `%PDF-` or `PK\x03\x04` returns 400.
- A valid type query returns template text with `Content-Type: text/plain`.
- An unknown type returns 400.

- [ ] **Step 2: Run tests to verify they fail**

Run from `apps/api`: `npx cross-env NODE_ENV=test tsx --test tests/exam-import-preview.test.ts`
Expected: FAIL because the module/routes do not exist.

- [ ] **Step 3: Install the approved extractors**

Run:
```bash
npm install -w apps/api pdf-parse mammoth
npm install -w apps/api -D @types/pdf-parse
```

- [ ] **Step 4: Implement extraction**

Create `documentText.ts`. Validate magic bytes before parsing: `%PDF-` for PDF and `PK\x03\x04` for DOCX. Use `pdf-parse` for PDF text and `mammoth.extractRawText({ buffer })` for DOCX text. Reject unsupported extensions/magic with `badRequest` Arabic messages. Enforce the existing `config.maxUploadBytes` in the route layer.

- [ ] **Step 5: Add raw-body parsing and endpoints**

In `app.ts`, before `app.use('/api/admin', adminRouter)`, add `express.raw` for `/api/admin/exams/:id/questions/import/preview` with PDF, DOCX, and `application/octet-stream` types and `limit: config.maxUploadBytes`. In `admin.ts`, add the template and preview routes under the existing admin-only router. Preview must check the exam exists, parse the uploaded buffer, and return `parseExamImportText(text, defaultType)` without writing anything.

- [ ] **Step 6: Run tests to verify they pass**

Run: `npm test -w apps/api`
Expected: PASS, including existing disclosure/grading tests.

- [ ] **Step 7: Commit**

```bash
git add apps/api/package.json package-lock.json apps/api/src/services/documentText.ts apps/api/src/app.ts apps/api/src/routes/admin.ts apps/api/tests/exam-import-preview.test.ts
git commit -m "feat(api): add exam import preview"
```

### Task 4: Commit reviewed questions

**Files:**
- Modify: `apps/api/src/routes/admin.ts`
- Test: `apps/api/tests/exam-import-commit.test.ts`

**Interfaces:**
- Consumes: `questionImportRowSchema`, `QuestionImportRow` from Task 1.
- Produces:
  - `POST /api/admin/exams/:id/questions/import/commit` → `{ questions: Array<Question & { options: AnswerOption[] }> }`
  - Request body: `{ questions: QuestionImportRow[] }`.

- [ ] **Step 1: Write the failing commit tests**

Create `apps/api/tests/exam-import-commit.test.ts`. Assert:
- Student token gets 403.
- An empty array returns 400 and creates no questions.
- An invalid TRUE_FALSE row returns 400 with `VALIDATION_ERROR` and creates no questions.
- A valid mixed batch creates MCQ, TRUE_FALSE, MULTIPLE_SELECT, and SHORT_ANSWER questions in one transaction.
- A client body containing `examId: 'other-exam'` still creates questions under the `:id` exam.
- `sortOrder` continues after the exam's current maximum in the submitted order.

- [ ] **Step 2: Run tests to verify they fail**

Run from `apps/api`: `npx cross-env NODE_ENV=test tsx --test tests/exam-import-commit.test.ts`
Expected: FAIL because the route does not exist.

- [ ] **Step 3: Implement the commit route**

Add the route to `admin.ts`:
- Parse body with `z.object({ questions: z.array(questionImportRowSchema).min(1).max(200) })`.
- Verify the exam exists; otherwise `notFound('الاختبار غير موجود')`.
- Reject when any row fails validation by throwing the Zod error.
- Compute `base = (max existing sortOrder ?? -1) + 1`; ignore any submitted `examId` and `sortOrder`, assigning `base + index`.
- In `prisma.$transaction`, use `tx.question.create` with nested `options.create` and explicit `sortOrder: option.sortOrder ?? index`.
- Return created questions with options ordered by `sortOrder`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -w apps/api`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/routes/admin.ts apps/api/tests/exam-import-commit.test.ts
git commit -m "feat(api): commit reviewed exam imports"
```

### Task 5: Admin import modal

**Files:**
- Create: `apps/web/src/components/admin/ExamImportModal.tsx`
- Modify: `apps/web/src/pages/admin/Exams.tsx:28-35`, `apps/web/src/pages/admin/Exams.tsx:140-174`
- Test: `D:\Temp\opencode\verify-exam-import-ui.cjs`

**Interfaces:**
- Consumes: `api.uploadFile`, `api.get`, `api.post`, existing `Modal`, `Button`, `Select`, `Field`, `TextInput`, `TextArea`, `Alert`, `Spinner`.
- Produces:
  - `ExamImportModal({ open, examId, onClose, onImported }: Props)`
  - Local `ImportedRow` type matching `QuestionImportRow`.

- [ ] **Step 1: Create the modal component**

Implement these visible steps in order:
1. Type dropdown, a live syntax example, and a `Download template` button. Fetch `/api/admin/exams/${examId}/questions/import/template?type=${type}` with `api.get<string>`; show its first lines in a `<pre>` and use the full text for a Blob named `exam-import-${type}.txt`.
2. File input accepting `.pdf,.docx` with fallback type `application/vnd.openxmlformats-officedocument.wordprocessingml.document` for `.docx`.
3. `Preview` button calling `api.uploadFile('/api/admin/exams/${examId}/questions/import/preview', file, mimeType)`.
4. Editable review table on desktop that stacks into cards on phones, with editable prompt, type, points, explanation, options/`expectedAnswer`, and inline Arabic warning/error text.
5. `Save N questions` button calling `api.post('/api/admin/exams/${examId}/questions/import/commit', { questions: rows })`.
6. On success call `onImported()` and `onClose()`.

Use responsive card rows with `min-w-0` and `max-w-full overflow-x-auto` where options are listed. Do not use a wide table.

- [ ] **Step 2: Wire the modal into the exam page**

In `Exams.tsx`, add `importOpen` state, an `استيراد من ملف` button in the selected exam header, and render `ExamImportModal` with `onImported={invalidate}`. Keep existing exam/question modals unchanged.

- [ ] **Step 3: Build the web app**

Run: `npm run build -w apps/web`
Expected: PASS with no TypeScript errors.

- [ ] **Step 4: Verify responsive UI outside chat**

Create `D:\Temp\opencode\verify-exam-import-ui.cjs` using `playwright-core` from the installed cached runtime and Chrome at `C:/Program Files/Google/Chrome/Application/chrome.exe`. Mock `/api/**`, open `/admin/exams`, open the import modal, and check 360/390/414/768/1024 widths:
- `document.documentElement.scrollWidth === clientWidth`.
- File input, template button, preview button, and save button are visible.
- Preview rows render as cards, not a wide table.
- Console errors are empty.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/admin/ExamImportModal.tsx apps/web/src/pages/admin/Exams.tsx
git commit -m "feat(web): add guided exam import modal"
```

### Task 6: Staging verification, report, and push

**Files:**
- Modify: `docs/deployment/SAMUEL-ACADEMY-STAGING-SETUP-REPORT.md`
- Test: `D:\Temp\opencode\verify-live-exam-import.cjs`
- Fixture: `D:\Temp\opencode\exam-import-sample.docx`

**Interfaces:**
- Consumes: all endpoints and UI from Tasks 1–5.
- Produces: a final Staging-only verification record and normal push to `staging/sa11-20261126`.

- [ ] **Step 1: Create a realistic DOCX fixture**

Create a `.docx` containing one question of each type using the exact template syntax, including Arabic True/False `A: True` and multiple-select answers. Keep it in `D:\Temp\opencode`, not in the repo.

- [ ] **Step 2: Run local full verification**

Run: `npm test && npm run build`
Expected: PASS. Also run a read-only check that no file under `apps/api/prisma/migrations` changed.

- [ ] **Step 3: Push normally to Staging**

Run: `git push origin staging/sa11-20261126`
Expected: fast-forward only. Do not force-push and do not push to `main`.

- [ ] **Step 4: Verify live Staging import flow**

Use `D:\Temp\opencode\verify-live-exam-import.cjs` with Playwright outside chat against `https://samuel-academy-staging.vercel.app`. Sign in with the existing demo admin, open `/admin/exams`, import `exam-import-sample.docx`, confirm four preview rows, fix no fields, save, and confirm four questions appear. Confirm a student can open that exam, submit answers, and see a score from the unchanged grading flow. Assert the API response to the exact web origin includes `Access-Control-Allow-Origin: https://samuel-academy-staging.vercel.app` and `Access-Control-Allow-Credentials: true`. Record zero console errors and no horizontal overflow at mobile width.

- [ ] **Step 5: Update the Staging report**

Add section `17.20 Exam file import with preview (Staging)` recording commits, endpoints, template syntax, fixture results, grading result, responsive checks, and the Production restoration checklist. Keep the existing `STAGING READY` verdict.

- [ ] **Step 6: Commit and push the report**

```bash
git add docs/deployment/SAMUEL-ACADEMY-STAGING-SETUP-REPORT.md
git commit -m "docs(staging): record exam import verification"
git push origin staging/sa11-20261126
```

- [ ] **Step 7: Final safety check**

Confirm no Production project, database, branch, environment, secret, or deployment was touched; no `.env.staging` was committed; and every git push was a normal push to `staging/sa11-20261126`.

## Self-review notes

- Spec coverage: guided upload, templates, preview/edit, commit, True/False Arabic options, unchanged grading, Staging-only push, no schema migration, and Production deferral are all assigned.
- Type consistency: all tasks use `QuestionImportRow` from Task 1 and the `ExamImportPreview` shape from Task 2.
- Review Focus ownership: wrong answer key → Tasks 2/4; invalid upload → Task 3; Arabic True/False → Task 2; cross-exam write → Task 4; answer leakage/grading → Tasks 3/6.
