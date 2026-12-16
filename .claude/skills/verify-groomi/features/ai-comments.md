# AI virtual reader comments

Groomi generates reader-style comments on a saved chapter from a persona the author configures
— age range, reading experience, interests, reactions, and how many comments. Generation runs
in the background so writing is not blocked. Comments are stored per chapter in SQLite, survive
reopening, and can be deleted one at a time or in a confirmed batch.

## Sub-features

- `comments-persona` sets age range, reading experience, interest, reaction and count chips.
- `comments-generate` runs generation from the saved manuscript and stores the results.
- `comments-background` keeps the editor usable and reports progress, cost and failure.
- `comments-persist` shows stored comments again when the chapter is reopened, newest first.
- `comments-select` selects comments with checkboxes and reports the selected count.
- `comments-delete` deletes the selection or all comments behind a confirmation.

## How to get to it (user POV)

- Open a chapter and scroll to `댓글 페르소나 설정` below the editor.
- Choose a count chip: `5개`, `10개`, `30개`, `50개`.
- Choose `댓글 생성`.
- Watch the `백그라운드 작업` panel in the top right for progress, cost, and failures; retry a
  failed task from its row.
- Tick `댓글 선택: <content>` checkboxes, then choose `선택 삭제` or `전체 삭제` and confirm `삭제`.

## Driving it with the verify-groomi harness

Preconditions:

- A chapter with saved manuscript text. The baseline `첫 회차` qualifies.
- An AI path. Either stub `globalThis.fetch` and configure OpenRouter through settings (real
  generation service, fake HTTP — preferred), or stub the `comment:generateComments` IPC channel
  when the comments are only a fixture for the UI behavior you are proving.
- Comments are stored per chapter; the baseline seeds none.

**Seed stored comments directly** when the journey is about listing or deleting rather than
generating. Do this before the window loads, or reload the renderer afterwards.

```js
const { withDatabase } = await load('db/connection.js');
const { createDocumentCommentRepository } = await load(
  'repositories/document-comment-repository.js',
);
await withDatabase(workspace, (db) =>
  createDocumentCommentRepository(db).insertComments(documents.first.id, [{ content: '첫 댓글' }]),
);
```

**Set the persona.** `await click('5개')`. The chip becomes selected and the generation payload
carries `count: 5`.

**Generate.** `await clickEnabled('댓글 생성')`. The pane shows the `댓글 생성 중…` overlay and the 저장
button for that chapter locks.

**Confirm the side effect.** Wait on the store, not the screen.

```js
await until(
  async () => (await service.listGeneratedComments(documents.first.path)).length === 5,
  'comments persisted',
);
await record('stored-comments.json', await service.listGeneratedComments(documents.first.path));
```

**Confirm the outgoing request** when driving through `globalThis.fetch`: the chat-completions
body must carry the saved manuscript and must not carry unsaved draft text. Count the calls so a
journey that should make none can assert zero.

**Read the background panel.** Rows carry `data-task-id` and `data-task-status` (`running`,
`done`, `error`). A completed OpenRouter task shows `사용 금액 USD <cost>`; a failed one shows the
localized reason, and its row's button retries it. The same call closes the panel.

```js
await js(
  `[...document.querySelectorAll('button')].find((b) => b.textContent.includes('백그라운드 작업')).click()`,
);
```

**Select.** Wait for `document.querySelectorAll('input[aria-label^="댓글 선택:"]').length === N`,
then click one. The body text reads `1개 선택됨`.

**Delete the selection.** `await click('선택 삭제')`, wait for the body to include
`선택한 댓글 1개를`, then confirm inside the open modal. Assert the store shrank.

```js
await js(
  `[...document.querySelectorAll('.modal-overlay--open button')].find((b) => b.textContent.trim() === '삭제').click()`,
);
```

**Delete all.** `await click('전체 삭제')`, wait for `댓글 <n>개를 모두`, confirm the same way,
and assert `listGeneratedComments` returns `[]`.

**Proof.** `shot('persona-settings')` before generating, `shot('comments-listed')` after,
`record('stored-comments.json', ...)` from the store, and `shot('after-delete')` with the store
readback alongside.

## Gotchas

- **Generation reads the saved manuscript, not what is on screen.** Text typed and not yet saved
  will not reach the model. Save, or let the debounce run, before asserting on prompt contents.
- An empty manuscript short-circuits: the app shows
  `초고는 회차 정보 생성에 사용되지 않습니다` and makes no AI request at all. A journey that
  expects a request must seed manuscript text.
- `댓글 생성` is disabled while `aiStatus` is not ready — that means Ollama reported down **and**
  no OpenRouter model is configured. The harness stubs `ollama:is-running` to `true`, but a
  scenario that sets it to `false` must also configure a model or the button never enables.
- **Stubbing `comment:generateComments` with a fixture skips persistence too.** The service that
  writes comments to SQLite lives behind that channel, so `listGeneratedComments` stays empty and
  any assertion on it times out. To prove persistence, delegate to the real service inside the
  stub and fake only the HTTP call:
  `stub('comment:generateComments', (_e, params) => withAiTaskUsage(() => service.generateComments(params)))`
  with `globalThis.fetch` replaced. `../scenarios/ai-comments.cjs` does exactly this. A bare
  fixture proves the UI only — say so when reporting.
- `댓글 생성` is disabled while `useAiStatus` runs its first check. Use `clickEnabled`, or the
  click lands on a disabled button and does nothing.
- Comments list newest first by creation date. Asserting on index `0` after a fresh generation
  picks the newest, not the first you seeded.
- The confirmation modal's `삭제` button is not unique on the page — scope the lookup to
  `.modal-overlay--open`, as above, or you may click a different control.
- Comment generation is allowed while a manuscript review is running, but 저장 is not. Do not
  assume one disabled button implies the others.
