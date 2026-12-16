// Feature: ai-comments / comments-persona, comments-generate, comments-persist,
// comments-select, comments-delete.
//
// Generation runs the REAL comment-generation service; only the outbound HTTP
// call is stubbed, at the OpenRouter boundary. That keeps prompt assembly,
// response parsing and SQLite persistence in the proof.
module.exports = async (ctx) => {
  const {
    js,
    until,
    click,
    clickEnabled,
    shot,
    record,
    service,
    documents,
    assert,
    stub,
    load,
    workspace,
  } = ctx;

  // --- Put the app on the OpenRouter path before the chapter mounts, so the
  // --- renderer's first aiStatus check already sees a usable configuration.
  const { getAiCredentials } = await load('services/ai-credentials.js');
  await (await getAiCredentials()).saveKey('test-openrouter-verify-key');
  await service.updateAiSettings('openrouter', 'test/remote-model');

  let chatCalls = 0;
  let lastBody = null;
  globalThis.fetch = async (url, options) => {
    const target = String(url);
    if (!target.endsWith('/chat/completions')) {
      throw new Error(`unexpected outbound request to ${target}`);
    }
    assert.equal(options.headers.Authorization, 'Bearer test-openrouter-verify-key');
    chatCalls++;
    lastBody = JSON.parse(options.body);
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                comments: Array.from({ length: 5 }, (_, index) => ({
                  content: `원격 댓글 ${index + 1}`,
                })),
              }),
            },
            finish_reason: 'stop',
          },
        ],
        usage: { prompt_tokens: 11, completion_tokens: 7, cost: 0.000123 },
      }),
    );
  };

  // Run the real service behind the IPC, capturing the persona payload on the way.
  const { withAiTaskUsage } = await load('services/ai-task-usage.js');
  let lastOptions = null;
  stub('comment:generateComments', (_event, params) => {
    lastOptions = structuredClone(params);
    return withAiTaskUsage(() => service.generateComments(params));
  });

  // Seed three stored comments so selection and deletion can be driven first.
  const { withDatabase } = await load('db/connection.js');
  const { createDocumentCommentRepository } = await load(
    'repositories/document-comment-repository.js',
  );
  await withDatabase(workspace, (db) =>
    createDocumentCommentRepository(db).insertComments(documents.first.id, [
      { content: '선택 삭제 댓글' },
      { content: '유지할 댓글' },
      { content: '전체 삭제 댓글' },
    ]),
  );

  await click('첫 회차');
  await until(() => js(`document.querySelector('input')?.value === '첫 회차'`), 'chapter opens');
  await until(
    () => js(`document.querySelectorAll('input[aria-label^="댓글 선택:"]').length === 3`),
    'seeded comments listed',
  );
  await shot('01-comments-listed');

  // 1. Select one, delete the selection behind the confirmation.
  await js(`document.querySelector('input[aria-label^="댓글 선택:"]').click()`);
  await until(() => js(`document.body.textContent.includes('1개 선택됨')`), 'one selected');
  await click('선택 삭제');
  await until(
    () => js(`document.body.textContent.includes('선택한 댓글 1개를')`),
    'selected deletion confirmation',
  );
  await shot('02-delete-confirmation');
  await js(
    `[...document.querySelectorAll('.modal-overlay--open button')].find((b) => b.textContent.trim() === '삭제').click()`,
  );
  await until(
    async () => (await service.listGeneratedComments(documents.first.path)).length === 2,
    'selected comment deleted from the store',
  );

  // 2. Delete the rest.
  await click('전체 삭제');
  await until(
    () => js(`document.body.textContent.includes('댓글 2개를 모두')`),
    'all deletion confirmation',
  );
  await js(
    `[...document.querySelectorAll('.modal-overlay--open button')].find((b) => b.textContent.trim() === '삭제').click()`,
  );
  await until(
    async () => (await service.listGeneratedComments(documents.first.path)).length === 0,
    'all comments deleted from the store',
  );

  // 3. Choose the persona count and generate for real.
  await click('5개');
  await clickEnabled('댓글 생성');
  await until(
    async () => (await service.listGeneratedComments(documents.first.path)).length === 5,
    'generated comments persisted to SQLite',
  );
  assert.equal(chatCalls, 1, 'one click must issue exactly one model request');
  assert.equal(lastOptions.count, 5, 'the 5개 chip must reach the generation payload');
  assert.equal(lastOptions.documentPath, documents.first.path);
  // Generation reads the saved manuscript, never the draft.
  assert.ok(
    lastBody.messages.some((message) => message.content.includes('기존에 저장된 원고')),
    'the prompt must carry the saved manuscript',
  );
  assert.ok(
    !lastBody.messages.some((message) => message.content.includes('기존에 저장된 초안')),
    'the prompt must not carry the draft',
  );
  await record('03-generation-options.json', lastOptions);
  await record(
    '04-stored-comments.json',
    await service.listGeneratedComments(documents.first.path),
  );

  await until(
    () => js(`document.querySelectorAll('input[aria-label^="댓글 선택:"]').length === 5`),
    'generated comments shown',
  );
  await shot('05-after-generation');

  // 4. They survive leaving the chapter and coming back.
  await click('두 번째 회차');
  await until(
    () => js(`document.querySelector('input')?.value === '두 번째 회차'`),
    'switched chapter',
  );
  await click('첫 회차');
  await until(
    () => js(`document.querySelectorAll('input[aria-label^="댓글 선택:"]').length === 5`),
    'comments reload for the reopened chapter',
  );
  await shot('06-comments-persist-after-switch');
};
