# Manuscript review

The author asks Groomi for an editorial read of the saved chapter. The AI scores five criteria
— context consistency, pacing, readability, character consistency and hook — each with a score
and a comment, plus an overall note. The result is held in the background-task store for the
rest of the session, so it can be reopened without spending another request. It is **not**
written to the chapter file — the modal says so: 결과는 저장되지 않습니다.

## Sub-features

- `review-generate` runs a review of the saved manuscript and holds the result.
- `review-view` opens the held review with its five criteria and overall comment.
- `review-regenerate` replaces the held review from inside the modal.
- `review-reopen` shows the same review again after closing, for the rest of the session.
- `review-locking` blocks 저장 while a review runs but leaves comment generation available.

## How to get to it (user POV)

- Open a chapter and choose `원고 리뷰 생성`.
- Choose `리뷰 보기` once a review exists.
- Inside the modal, choose `다시 생성` to replace it, or `닫기` to leave.

## Driving it with the verify-groomi harness

Preconditions:

- A chapter with saved manuscript text — the baseline `첫 회차` qualifies.
- An AI path: stub `globalThis.fetch` for a real end-to-end review, or
  `stub('review:generate', ...)` when the review body is a fixture for the UI behavior.
- The baseline seeds no review, so `리뷰 보기` is disabled until one is generated.

- **Stub the review result** when proving the UI. The handler receives the chapter path, so
  assert it: `stub('review:generate', async (_event, targetPath) => { assert.equal(targetPath, documents.first.path); return { result: { criteria: { ... }, overallComment: '...' } }; })`.
  Return a `criteria` object keyed by `contextConsistency`, `pacing`, `readability`,
  `characterConsistency` and `hook`, each `{ score, comment }`.
- **Gate the stub** to observe the in-flight state. Hold the first call on a promise you resolve
  from the scenario, so you can assert what is locked while the review runs.
- **Generate.** Run `await clickEnabled('원고 리뷰 생성')` and wait for the stub to be entered.
  A plain `click` fires before `useAiStatus` finishes and does nothing.
- **Assert locking.** While the review is in flight, the 저장 button is `disabled === true` and
  the `댓글 생성` button is `disabled === false`. Both are real user-visible states; assert both,
  because one does not imply the other.
- **Release and open.** Resolve the gate, wait for
  `[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '리뷰 보기' && !b.disabled)`,
  then `await click('리뷰 보기')`. The modal carries `[aria-label="원고 리뷰"]` and contains the
  overall comment.
- **Assert the shape.** `document.querySelectorAll('[aria-label="원고 리뷰"] h3').length === 6`
  — five criteria plus the overall section.
- **Regenerate.** Run `await click('다시 생성')` and wait for the modal text to change to the
  second result. The stub call count must have increased by exactly one.
- **Close and reopen.** `await click('닫기')`, wait for
  `!document.querySelector('[aria-label="원고 리뷰"]')`, then `await click('리뷰 보기')` and
  assert the regenerated text is still there.
- **Check how far "stored" goes.** Switch to another chapter and back. `리뷰 보기` is still
  enabled and still holds the review, but
  `(await service.getDocument(path)).document.review` is `undefined` — nothing was written to
  the chapter. Assert both, so a future change that starts persisting it is noticed.
- **Verified.** `../scenarios/manuscript-review.cjs` is this journey end to end.
- **Proof.** Before screenshotting the modal, wait for its entry animation to finish:
  `Number(getComputedStyle(document.querySelector('.modal-overlay--open')).opacity) >= 0.99`.
  Then `shot('review-modal')`, and `shot('review-reopened')` after the close/reopen cycle.

## Gotchas

- **A review is not persisted.** It lives in the in-memory background-task store. It survives
  switching chapters within a session, but not reloading the renderer or restarting the app, and
  it never reaches the workspace folder. Do not report "the review was saved".
- **`원고 리뷰 생성` is disabled until `useAiStatus` resolves.** Clicking it before then does
  nothing at all and the failure surfaces later as a timeout on the stub. Use `clickEnabled`.
- **Screenshotting the modal too early captures a half-faded overlay.** Always wait on the
  computed opacity, not on the modal element existing.
- `리뷰 보기` stays disabled until a review exists for that chapter. A journey that opens it
  first must generate or seed one.
- Review runs against the saved manuscript. Unsaved typing is not reviewed.
- Review generation is deliberately concurrent with comment generation — it does not go through
  the serialized workspace queue. Do not write a journey that assumes one blocks the other;
  assert the real matrix (저장 locked, 댓글 생성 free).
- `다시 생성` replaces the held review. A journey comparing before and after must capture the
  first result before regenerating.
- Stubbing `review:generate` proves the modal and the task-store round-trip, not the prompt or
  the model's output shape. For the real path, stub `globalThis.fetch` instead and assert the
  outgoing `json_schema` request.
- The five criteria keys are part of the stored shape. A stub missing one renders a modal with
  fewer than six `h3`s, which looks like a UI regression but is a bad fixture.
