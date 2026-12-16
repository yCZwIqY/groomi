// Feature: manuscript-review / review-generate, review-view, review-regenerate,
// review-reopen, review-locking.
// The review body is a fixture (stubbed IPC), so this proves the modal, the
// locking matrix and where the result does and does not live -- not the prompt
// or the model output.
module.exports = async (ctx) => {
  const { js, until, click, clickEnabled, shot, record, documents, assert, stub } = ctx;

  await click('첫 회차');
  await until(() => js(`document.querySelector('input')?.value === '첫 회차'`), 'chapter opens');
  await until(() => js(`!!document.querySelector('[aria-label="원고 본문"]')`), 'manuscript pane');

  let reviewCalls = 0;
  let releaseReview;
  const reviewGate = new Promise((resolve) => (releaseReview = resolve));
  let concurrentComments = 0;

  stub('comment:generateComments', async () => {
    concurrentComments++;
    return { result: [] };
  });
  stub('review:generate', async (_event, targetPath) => {
    assert.equal(targetPath, documents.first.path, 'review must target the open chapter');
    reviewCalls++;
    if (reviewCalls === 1) await reviewGate;
    return {
      result: {
        criteria: Object.fromEntries(
          ['contextConsistency', 'pacing', 'readability', 'characterConsistency', 'hook'].map(
            (key) => [key, { score: 8, comment: '"기존에 저장된 원고"의 흐름이 자연스럽다.' }],
          ),
        ),
        overallComment: '리뷰 총평 ' + reviewCalls,
      },
    };
  });

  // 1. Generate, and hold the result so the in-flight state can be observed.
  await clickEnabled('원고 리뷰 생성');
  await until(() => reviewCalls === 1, 'review in progress');
  assert.equal(
    await js(
      `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '저장').disabled`,
    ),
    true,
    '저장 must lock while a review runs',
  );
  assert.equal(
    await js(
      `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '댓글 생성')?.disabled`,
    ),
    false,
    '댓글 생성 must stay available while a review runs',
  );
  await shot('01-review-in-flight');

  // 2. Comment generation really is allowed concurrently.
  await clickEnabled('댓글 생성');
  await until(() => concurrentComments === 1, 'comments allowed during review');

  releaseReview();
  await until(
    () =>
      js(
        `[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '리뷰 보기' && !b.disabled)`,
      ),
    'review available',
  );

  // 3. Open it and check the shape.
  await click('리뷰 보기');
  await until(
    () =>
      js(`document.querySelector('[aria-label="원고 리뷰"]')?.textContent.includes('리뷰 총평 1')`),
    'review modal opens',
  );
  assert.equal(
    await js(`document.querySelectorAll('[aria-label="원고 리뷰"] h3').length`),
    6,
    'five criteria plus the overall section',
  );
  await until(
    () =>
      js(
        `Number(getComputedStyle(document.querySelector('.modal-overlay--open')).opacity) >= 0.99`,
      ),
    'modal entry animation complete',
  );
  await shot('02-review-modal');

  // 4. Regenerate replaces it.
  await click('다시 생성');
  await until(
    () =>
      js(`document.querySelector('[aria-label="원고 리뷰"]')?.textContent.includes('리뷰 총평 2')`),
    'review regenerated',
  );
  assert.equal(reviewCalls, 2, 'regeneration must issue exactly one more request');

  // 5. Close and reopen: the regenerated review is still available in the session.
  await click('닫기');
  await until(() => js(`!document.querySelector('[aria-label="원고 리뷰"]')`), 'review closes');
  await click('리뷰 보기');
  await until(
    () =>
      js(`document.querySelector('[aria-label="원고 리뷰"]')?.textContent.includes('리뷰 총평 2')`),
    'reopened review shows the regenerated result',
  );
  await until(
    () =>
      js(
        `Number(getComputedStyle(document.querySelector('.modal-overlay--open')).opacity) >= 0.99`,
      ),
    'reopen animation complete',
  );
  await shot('03-review-reopened');

  // 6. How far does "stored" go? The modal says 결과는 저장되지 않습니다, so find out
  //    what actually survives leaving the chapter.
  await click('닫기');
  await until(() => js(`!document.querySelector('[aria-label="원고 리뷰"]')`), 'review closes');
  await click('두 번째 회차');
  await until(
    () => js(`document.querySelector('input')?.value === '두 번째 회차'`),
    'switched chapter',
  );
  await click('첫 회차');
  await until(() => js(`document.querySelector('input')?.value === '첫 회차'`), 'chapter reopens');
  const afterSwitch = await js(
    `(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '리뷰 보기'); return { present: !!b, disabled: b?.disabled ?? null }; })()`,
  );
  const storedOnDisk =
    (await ctx.service.getDocument(documents.first.path)).document.review ?? null;
  await record('review-calls.json', {
    reviewCalls,
    concurrentComments,
    afterChapterSwitch: afterSwitch,
    reviewPersistedOnDisk: storedOnDisk,
  });
  // The review lives in the background-task store, not in the chapter file.
  assert.equal(storedOnDisk, null, 'a review must not be claimed as persisted to the chapter');
  await shot('04-after-chapter-switch');
};
