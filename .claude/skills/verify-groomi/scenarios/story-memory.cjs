// Feature: story-memory / memory-review, memory-edit, memory-save, memory-preserve.
// No stubs at all: this drives the real modal and the real persistence path.
// (memory-generate, which needs an AI boundary, is not covered here.)
module.exports = async (ctx) => {
  const {
    js,
    until,
    click,
    clickEnabled,
    edit,
    shot,
    record,
    service,
    documents,
    assert,
    insertText,
  } = ctx;
  const manuscriptText = '회차 정보 저장 후에도 유지할 원고';

  await click('첫 회차');
  await until(() => js(`document.querySelector('input')?.value === '첫 회차'`), 'chapter opens');
  await click('분할보기');
  await until(
    () => js(`document.querySelectorAll('[contenteditable="true"]').length === 2`),
    'split view',
  );

  // Unsaved text in the editor, to prove the modal does not discard it.
  await edit(manuscriptText, 0);

  // 1. Open the per-chapter memory modal.
  await clickEnabled('회차 정보 보기');
  await until(
    () => js(`!!document.querySelector('.modal-overlay--open textarea')`),
    'story memory modal opens',
  );
  await until(
    () => js(`!!document.querySelector('[aria-label="현재까지 줄거리"]')`),
    'synopsis tab is the default',
  );
  await until(
    () =>
      js(
        `Number(getComputedStyle(document.querySelector('.modal-overlay--open')).opacity) >= 0.99`,
      ),
    'modal animation complete',
  );
  await shot('01-memory-modal-synopsis');

  // 2. Add a character by hand.
  await click('등장인물');
  await click('인물 추가');
  await until(
    () => js(`!!document.querySelector('.modal-overlay--open input[placeholder="이름"]')`),
    'character row added',
  );
  await js(`document.querySelector('.modal-overlay--open input[placeholder="이름"]').focus()`);
  insertText('테스트 인물');
  await js(`(() => {
    const select = document.querySelector('.modal-overlay--open select[aria-label="인물 상태"]');
    select.value = 'dead';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await shot('02-memory-modal-character');

  // 3. Save — the modal's 저장, not the chapter's.
  await js(`(() => {
    const modal = document.querySelector('.modal-overlay--open');
    [...modal.querySelectorAll('button')].find((b) => b.textContent.trim() === '저장').click();
  })()`);
  await until(
    () => js(`!document.querySelector('.modal-overlay--open')`),
    'story memory modal closes after save',
  );

  // 4. The edit reached the chapter on disk.
  await until(
    async () =>
      (await service.getDocument(documents.first.path)).document.storyMemory?.characters?.[0]
        ?.status === 'dead',
    'character status persisted',
  );
  const stored = (await service.getDocument(documents.first.path)).document.storyMemory;
  assert.equal(stored.characters[0].name, '테스트 인물');
  await record('03-stored-story-memory.json', stored);

  // 5. Saving the memory must not have discarded the unsaved manuscript edit.
  assert.equal(
    await js(`document.querySelectorAll('[contenteditable="true"]')[0].textContent`),
    manuscriptText,
    'manuscript edit must survive the memory modal',
  );

  // 6. ...and it must still be there after leaving the chapter and coming back.
  await click('두 번째 회차');
  await until(
    () => js(`document.querySelector('input')?.value === '두 번째 회차'`),
    'switched chapter',
  );
  await until(
    async () =>
      (await service.getDocument(documents.first.path)).document.draft.content.includes(
        manuscriptText,
      ),
    'manuscript flushed on chapter switch',
  );
  await click('첫 회차');
  await until(() => js(`document.querySelector('input')?.value === '첫 회차'`), 'chapter reopens');
  await click('분할보기');
  await until(
    () =>
      js(
        `document.querySelectorAll('[contenteditable="true"]')[0]?.textContent === ${JSON.stringify(manuscriptText)}`,
      ),
    'reopened chapter shows the manuscript edit',
  );
  await clickEnabled('회차 정보 보기');
  await until(
    () => js(`!!document.querySelector('.modal-overlay--open textarea')`),
    'memory modal reopens',
  );
  await click('등장인물');
  await until(
    () =>
      js(
        `document.querySelector('.modal-overlay--open input[placeholder="이름"]')?.value === '테스트 인물'`,
      ),
    'saved character is shown again',
  );
  await until(
    () =>
      js(
        `Number(getComputedStyle(document.querySelector('.modal-overlay--open')).opacity) >= 0.99`,
      ),
    'reopen animation complete',
  );
  await shot('04-memory-reopened-character');
};
