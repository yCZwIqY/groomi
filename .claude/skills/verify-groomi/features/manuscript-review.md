# Manuscript review

The author asks Groomi for an editorial read of the saved chapter. The AI scores five criteria
— context consistency, pacing, readability, character consistency and hook — each with a score
and a comment, plus an overall note. The result is stored on the chapter, so reopening shows the
same review without spending another request.

## Sub-features

- `review-generate` runs a review of the saved manuscript and stores it.
- `review-view` opens the stored review with its five criteria and overall comment.
- `review-regenerate` replaces the stored review from inside the modal.
- `review-reopen` shows the stored review again after closing.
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
- **Generate.** Run `await click('원고 리뷰 생성')` and wait for the stub to be entered.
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
  assert the regenerated text is still there — proof it was stored, not held in memory.
- **Proof.** Before screenshotting the modal, wait for its entry animation to finish:
  `Number(getComputedStyle(document.querySelector('.modal-overlay--open')).opacity) >= 0.99`.
  Then `shot('review-modal')`, and `shot('review-reopened')` after the close/reopen cycle.

## Gotchas

- **Screenshotting the modal too early captures a half-faded overlay.** Always wait on the
  computed opacity, not on the modal element existing.
- `리뷰 보기` stays disabled until a review exists for that chapter. A journey that opens it
  first must generate or seed one.
- Review runs against the saved manuscript. Unsaved typing is not reviewed.
- Review generation is deliberately concurrent with comment generation — it does not go through
  the serialized workspace queue. Do not write a journey that assumes one blocks the other;
  assert the real matrix (저장 locked, 댓글 생성 free).
- `다시 생성` replaces the stored review. A journey comparing before and after must capture the
  first result before regenerating.
- Stubbing `review:generate` proves the modal and the storage round-trip, not the prompt or the
  model's output shape. For the real path, stub `globalThis.fetch` instead and assert the
  outgoing `json_schema` request.
- The five criteria keys are part of the stored shape. A stub missing one renders a modal with
  fewer than six `h3`s, which looks like a UI regression but is a bad fixture.
