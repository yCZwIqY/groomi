// Feature: manuscript-editing / `edit-save` and `edit-persist`.
// Drives the real user path: open a chapter from the sidebar, switch to split
// view, type into the draft pane, press 저장, then prove the text survived by
// reading it back from the workspace and by reopening the chapter.
module.exports = async (ctx) => {
  const { js, until, click, edit, shot, record, service, documents, assert } = ctx;
  const typed = '검증 실행에서 입력한 초안';

  // 1. Open the chapter the way a user does, from the sidebar.
  await click('첫 회차');
  await until(() => js(`document.querySelector('input')?.value === '첫 회차'`), 'chapter opens');
  await until(() => js(`!!document.querySelector('[aria-label="원고 본문"]')`), 'manuscript pane');

  await click('분할보기');
  await until(
    () => js(`document.querySelectorAll('[contenteditable="true"]').length === 2`),
    'split view shows draft and manuscript',
  );
  await until(
    () =>
      js(`(() => {
        const editors = document.querySelectorAll('[contenteditable="true"]');
        return editors[0]?.textContent === '기존에 저장된 초안'
          && editors[1]?.textContent === '기존에 저장된 원고';
      })()`),
    'seeded draft and manuscript hydrate',
  );
  await shot('01-split-view-before-edit');

  // 2. Type into the draft pane and save.
  await edit(typed, 0);
  await until(
    () =>
      js(
        `[...document.querySelectorAll('button')].some((button) => button.textContent.trim() === '저장' && !button.disabled)`,
      ),
    'save button enabled',
  );
  await click('저장');
  await until(() => js(`document.body.textContent.includes('저장완료')`), 'save toast');
  await shot('02-after-save');

  // 3. Side effect: the workspace on disk holds the new draft.
  const stored = await service.getDocument(documents.first.path);
  assert.ok(
    stored.document.draft.content.includes(typed),
    `draft was not persisted: ${stored.document.draft.content}`,
  );
  assert.ok(
    stored.document.manuscript.content.includes('기존에 저장된 원고'),
    'saving the draft must not clobber the manuscript',
  );
  await record('03-stored-document.json', {
    documentPath: documents.first.path,
    draft: stored.document.draft.content,
    manuscript: stored.document.manuscript.content,
    charsWithSpaces: stored.document.draft.charsWithSpaces,
  });

  // 4. Reopen through the UI, not through a setter, to prove what a user would see.
  await click('두 번째 회차');
  await until(
    () => js(`document.querySelector('input')?.value === '두 번째 회차'`),
    'switched to the second chapter',
  );
  await click('첫 회차');
  await until(() => js(`document.querySelector('input')?.value === '첫 회차'`), 'chapter reopens');
  // Reopening resets the view tab to 원고만, so the draft pane must be asked for again.
  await click('분할보기');
  await until(
    () => js(`document.querySelectorAll('[contenteditable="true"]').length === 2`),
    'split view restored',
  );
  await until(
    () =>
      js(
        `document.querySelectorAll('[contenteditable="true"]')[0]?.textContent === ${JSON.stringify(typed)}`,
      ),
    'reopened chapter shows the saved draft',
  );
  await shot('04-reopened-shows-saved-draft');
};
