# Story memory

Story memory is Groomi's per-chapter record of what has happened so far: a running synopsis,
events graded by importance, a character roster, and unresolved plot hooks (떡밥). The author
generates it from the saved manuscript, reviews and edits it in a tabbed modal, and saves it to
the chapter. Later chapters use it as context, so a wrong roster quietly degrades every
downstream generation.

## Sub-features

- `memory-generate` produces synopsis, events, characters and plot hooks from the saved manuscript.
- `memory-review` opens the tabbed modal to read and edit each section.
- `memory-edit` adds, changes and deletes characters, events and plot hooks by hand.
- `memory-save` stores the reviewed memory on the chapter.
- `memory-preserve` keeps unsaved manuscript edits intact across the modal and chapter switches.
- `memory-group-view` shows the latest chapter's memory read-only on a long-form group page.

## How to get to it (user POV)

- Open a chapter and choose `회차 정보 생성` to generate.
- Choose `회차 정보 보기` to open the stored memory for review.
- Inside the modal, choose a tab: `현재까지 줄거리`, `사건`, `등장인물`, `떡밥`.
- Choose `인물 추가` to add a character; choose `항목 <n> 삭제` to remove a row.
- Choose `저장` in the modal to store.
- Open a 장편 group's detail page to read the latest chapter's memory read-only.

## Driving it with the verify-groomi harness

Preconditions:

- A chapter with saved manuscript text — the baseline `첫 회차` qualifies.
- For `memory-generate`, an AI path: stub `globalThis.fetch` with an OpenRouter-shaped
  `json_schema` response (preferred), or stub the story-memory IPC channel when the generated
  content is only a fixture.
- `memory-review`, `memory-edit` and `memory-save` need no stub at all when memory already
  exists — drive them with nothing mocked.

**Generate.** `await clickEnabled('회차 정보 생성')`. The chapter pane shows the `회차 정보 생성 중…`
overlay and a background task appears.

**Confirm the side effect.** Wait on the store.

```js
await until(
  async () =>
    (await service.getDocument(documents.first.path)).document.storyMemory?.synopsis ===
    '원격 생성 줄거리',
  'story memory persisted',
);
const stored = await service.getDocument(documents.first.path);
await record('story-memory.json', stored.document.storyMemory);
```

**Seed memory without AI** when the journey is about review or editing: build the shape
`{ synopsis, events: [], characters: [], plotHooks: [] }` and pass it through
`service.saveStoryMemory` before the window loads, or reload the renderer afterwards.

**Open the modal.** `await clickEnabled('회차 정보 보기')`, then wait for
`document.querySelector('.modal-overlay--open textarea')`. The synopsis textarea carries
`[aria-label="현재까지 줄거리"]`.

**Switch tabs.** `await click('등장인물')`, `await click('사건')`, `await click('떡밥')`.

**Add a character.** Choose `인물 추가`, focus the new row's name field, type, then set the
status through its select. Other handles on that row are `[aria-label="인물 정보"]`,
`[aria-label="인물 키워드"]` and `[aria-label="인물 <n> 행동 요약"]`.

```js
await click('인물 추가');
await js(`document.querySelector('.modal-overlay--open input[placeholder="이름"]').focus()`);
insertText('테스트 인물');
await js(`(() => {
  const select = document.querySelector('.modal-overlay--open select[aria-label="인물 상태"]');
  select.value = 'dead';
  select.dispatchEvent(new Event('change', { bubbles: true }));
})()`);
```

**Edit events and hooks.** Rows expose `[aria-label="사건 <n> 내용"]` and
`[aria-label="복선 <n> 내용"]`; each row deletes through `[aria-label="항목 <n> 삭제"]`.

**Save the modal.** The modal's own 저장 is not the chapter's — scope it, then wait for the
modal to close.

```js
await js(`(() => {
  const modal = document.querySelector('.modal-overlay--open');
  [...modal.querySelectorAll('button')].find((b) => b.textContent.trim() === '저장').click();
})()`);
await until(() => js(`!document.querySelector('.modal-overlay--open')`), 'memory saved');
```

**Confirm the stored edit.** Assert against the store — for example that
`document.storyMemory.characters[0].status === 'dead'` — and `record` it.

**Confirm the manuscript survived.** Assert the editor still holds the text that was there
before the modal opened, then switch chapters and back and assert
`service.getDocument(path).document.draft.content` still contains it.

**Proof.** `shot('memory-modal-characters')` with the edited row visible,
`record('story-memory.json', ...)` from the store after saving, and `shot('manuscript-intact')`
after returning to the chapter.

## Gotchas

- `memory-review`, `memory-edit`, `memory-save` and `memory-preserve` are covered end to end by
  `../scenarios/story-memory.cjs`, with no stubs. `memory-generate` and `memory-group-view` are
  not yet covered.
- A saved character comes back with more fields than you set — `id`, `introducedAt`,
  `introducedAtTitle`, `recordedAt` are added by the service. Assert on the fields you set, not
  on deep equality.
- `회차 정보 생성` and `회차 정보 보기` are disabled while `useAiStatus` is checking or a
  background task is running. Use `clickEnabled`.
- **The modal's 저장 and the chapter's 저장 are both labelled `저장`.** A bare `click('저장')`
  while the modal is open may hit the wrong one. Always scope to `.modal-overlay--open`.
- Generation uses the saved manuscript and ignores the draft. Unsaved typing will not appear in
  the prompt — this is deliberate, not a bug, and a journey asserting otherwise is wrong.
- An empty manuscript short-circuits with the toast
  `초고는 회차 정보 생성에 사용되지 않습니다` and makes no AI request.
- Characters carry forward: generation updates the previous chapter's roster rather than
  replacing it, and plot hooks disappear once resolved in that chapter. A journey asserting an
  exact roster must account for what earlier chapters already contributed.
- Saving the memory must not discard manuscript edits made before the modal opened. That
  regression is invisible until you switch chapters and come back — include that step.
- The group detail memory view is read-only and reflects the most recent chapter in the group,
  not the chapter you last edited. It also only exists for 장편 groups; 단편 groups keep chapters
  independent and have no carried-forward memory.
- A chapter is locked for save and comment generation while its memory generation runs. Wait for
  the background task to finish before driving anything else on that chapter.
