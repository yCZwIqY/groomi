# Manuscript editing and saving

A chapter holds two independent texts — 초안 (draft) and 원고 (manuscript) — shown side by side
or one at a time. The author types into either, uses the writing tools for Korean punctuation
and symbols, and Groomi saves on a debounce, on chapter switch, on route change, and on window
close. A failed save must not lose typed text and must not let the author navigate away from it.

## Sub-features

- `edit-open` opens a chapter from the sidebar and hydrates both saved texts.
- `edit-views` switches between 초안만, 분할보기 and 원고만.
- `edit-save` persists typed text through the 저장 button and through the debounce.
- `edit-persist` shows the saved text again after leaving the chapter and returning.
- `edit-flush` saves pending text when switching chapter, changing route, or closing the window.
- `edit-tools` inserts punctuation and symbols at the caret, undoes, and toggles 집중 모드.
- `edit-save-failure` keeps typed text on screen and blocks navigation when a save fails.

## How to get to it (user POV)

- Choose a chapter title in the left sidebar from any route.
- Choose a chapter card on the `/workroom` dashboard.
- Choose a view tab: `초안만`, `분할보기`, or `원고만`.
- Choose `집중 모드` to write full-screen, `집중 모드 종료` to leave.
- Choose `저장`, or stop typing and let the debounce save.
- Choose the `기호` / `문장부호 · 특수기호` toolbar control in either editor pane.

## Driving it with the verify-groomi harness

Preconditions:

- Baseline seed: `첫 회차` holds `기존에 저장된 초안` and `기존에 저장된 원고`; `두 번째 회차` is empty.
- No stubs. This feature touches no external system.

**Open the chapter.** Choose `첫 회차`. The title input holds the chapter name and
`[aria-label="원고 본문"]` exists.

```js
await click('첫 회차');
await until(() => js(`document.querySelector('input')?.value === '첫 회차'`), 'chapter opens');
await until(() => js(`!!document.querySelector('[aria-label="원고 본문"]')`), 'manuscript pane');
```

**Show both texts.** Choose `분할보기`. Editor `0` is 초안, editor `1` is 원고, and they hydrate
to `기존에 저장된 초안` and `기존에 저장된 원고`.

```js
await click('분할보기');
await until(
  () => js(`document.querySelectorAll('[contenteditable="true"]').length === 2`),
  'split view',
);
```

**Type.** `await edit('<text>', 0)` for the draft, `await edit('<text>', 1)` for the manuscript.
The helper selects the pane's existing contents, replaces them, and waits for the text to land.

**Save.** Wait for the button to enable, then choose it. A `저장완료` toast appears.

```js
await until(
  () =>
    js(
      `[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '저장' && !b.disabled)`,
    ),
  'save enabled',
);
await click('저장');
await until(() => js(`document.body.textContent.includes('저장완료')`), 'save toast');
```

**Confirm the side effect.** Read the chapter back and assert the draft gained the text while
the manuscript is untouched. The file on disk is `<workspace>/<title>.json`.

```js
const stored = await service.getDocument(documents.first.path);
assert.ok(stored.document.draft.content.includes(typed));
await record('stored-document.json', stored.document);
```

**Confirm persistence through the UI.** Choose `두 번째 회차`, wait for the title input to read
it, choose `첫 회차`, wait again, then choose `분할보기` and assert editor `0` holds the saved
text. Screenshot this screen — it is the proof.

**Flush on navigate.** Type without pressing 저장, then click the settings link and wait for the
settings page. `service.getDocument(path)` holds the typed text.

```js
await js(`document.querySelector('a[href="/setting"]').click()`);
```

**Insert punctuation.** Place the caret at the end and open the menu from the pane's toolbar.
Wait for `[aria-label="…… 삽입"]`, click it, and the manuscript gains `……` at the caret.
`[aria-label="※ 삽입"]` and `[aria-label="✓ 삽입"]` work the same way;
`[aria-label="기호 메뉴 닫기"]` dismisses the menu.

```js
await js(`(() => {
  const editor = document.querySelector('[aria-label="원고 본문"]');
  editor.focus();
  const selection = getSelection();
  selection.selectAllChildren(editor);
  selection.collapseToEnd();
  editor.closest('section').querySelector('[aria-label="문장부호 · 특수기호"]').click();
})()`);
```

**Undo.** Click the pane's `[aria-label="실행 취소 (Ctrl+Z)"]` and wait for the text to return.
See Gotchas — one click is not always one step.

**Focus mode.** `await click('집중 모드')`, wait for `집중 모드 종료` in the body text, then
`await click('집중 모드 종료')`.

**Save failure.** Make the chapter file unwritable by renaming
`<workspace>/scripts/<document.id>.json` aside and creating a directory in its place. Type, then
choose another chapter. The status line `.typo-b6-r` starts with `저장 실패`, the title input
still reads `첫 회차`, and the typed text is still in the editor. A route change is blocked too —
`location.pathname` stays `/manuscript`. Restore the file, choose `저장`, and the retry succeeds.

**Proof.** `shot('before-edit')`, `shot('after-save')`, `record('stored-document.json', ...)`,
`shot('reopened')`. `../scenarios/manuscript-save.cjs` is this journey, end to end.

## Gotchas

- **Reopening a chapter resets the view tab to 원고만.** After coming back to a chapter, the only
  `[contenteditable="true"]` on screen is the manuscript — index `0` is 원고, not 초안. Click
  `분할보기` again before asserting on the draft. This silently inverts the panes and is the
  single most likely way to prove the wrong thing.
- The `저장` button is disabled while a background task is running for that chapter, and while a
  manuscript review is in flight. Use `clickEnabled('저장')` rather than clicking blind — a click
  on a disabled button succeeds silently and the failure only shows up later as a timeout.
- Saving is debounced. `service.getDocument` immediately after `edit()` will often still show the
  old text. Wait on the stored value with `until`, not on a sleep.
- Tiptap normalizes what it stores: typed text comes back wrapped as
  `<p style="text-align: left;">…</p>`. Assert with `.includes(text)`, never equality against the
  raw string you typed.
- Undo coalesces keystrokes unpredictably. `tests/electron-ui.cjs` clicks undo up to twice with a
  550 ms gap and breaks when the text matches — copy that loop rather than asserting after one
  click.
- `edit()` replaces the pane's whole contents. To append, read the current text and type the
  concatenation.
- `두 번째 회차` starts empty — a journey that needs existing manuscript text must use `첫 회차`
  or seed its own.
