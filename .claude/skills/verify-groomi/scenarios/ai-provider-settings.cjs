// Feature: ai-provider-settings / ai-provider, ai-key-store, ai-key-check,
// ai-model-recommend, ai-model-search, ai-usage, ai-key-delete.
//
// globalThis.fetch is stubbed at the OpenRouter boundary. Everything the app
// does with the key -- encrypting it, keeping it out of the renderer, excluding
// it from backups -- is real.
const fs = require('node:fs/promises');
const path = require('node:path');

const TEST_KEY = 'test-openrouter-verify-key';
const PAID_IDS = [
  'anthropic/claude-opus-5.5',
  'openai/gpt-6.1-sol',
  'anthropic/claude-sonnet-5.5',
  'upstage/solar-mini4',
  'upstage/solar-pro4',
  'deepseek/deepseek-v4.1-flash',
];

module.exports = async (ctx) => {
  const { js, until, click, type, shot, record, service, assert, root, insertText } = ctx;

  let chatCalls = 0;
  let keyCalls = 0;
  const describe = (id, name, free) => ({
    id,
    name: name ?? id,
    context_length: 32768,
    architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    supported_parameters: ['response_format'],
    pricing: free
      ? { prompt: '0', completion: '0' }
      : { prompt: '0.000001', completion: '0.000002' },
  });

  globalThis.fetch = async (url, options) => {
    const target = String(url);
    // The model catalogue is fetched without an Authorization header.
    if (target.endsWith('/models')) {
      return new Response(
        JSON.stringify({
          data: [
            ...PAID_IDS.map((id) => describe(id)),
            describe('test/remote-model', 'Test Remote Model'),
            describe('test/free-model:free', 'Test Free Model', true),
          ],
        }),
      );
    }
    assert.equal(options.headers.Authorization, `Bearer ${TEST_KEY}`);
    if (target.endsWith('/key')) {
      keyCalls++;
      return new Response(
        JSON.stringify({
          data: {
            usage: 1.25,
            usage_daily: 0.05,
            usage_monthly: 0.25,
            limit: 10,
            limit_remaining: 8.75,
            free_model_daily_requests: { used: 5, limit: 50, remaining: 45 },
          },
        }),
      );
    }
    chatCalls++;
    throw new Error(`settings must never generate: unexpected call to ${target}`);
  };

  // 1. Open settings and expand the AI section.
  await js(`document.querySelector('a[href="/setting"]').click()`);
  await until(
    () => js(`document.body.textContent.includes('원고 백업·복원')`),
    'settings page loaded',
  );
  await js(`(() => {
    const section = [...document.querySelectorAll('section')]
      .find((element) => element.querySelector('h3')?.textContent === 'AI 모델 설정');
    section.querySelector('button[aria-expanded]').click();
  })()`);

  // The section fetches its settings after expanding; its controls are inert
  // until that finishes.
  await until(
    () => js(`!document.body.textContent.includes('AI 설정을 불러오는 중입니다.')`),
    'AI settings finished loading',
  );

  // 2. Switch the provider to OpenRouter.
  await js(`(() => {
    const section = [...document.querySelectorAll('section')]
      .find((element) => element.querySelector('h3')?.textContent === 'AI 모델 설정');
    const label = [...section.querySelectorAll('label')]
      .find((element) => element.textContent === 'AI 제공자');
    document.getElementById(label.htmlFor).click();
  })()`);
  await click('OpenRouter · 온라인');
  await until(
    () => js(`!!document.querySelector('#openrouter-api-key:not(:disabled)')`),
    'OpenRouter controls enabled',
  );
  await shot('01-openrouter-selected');

  // 3. Save the key. The input must be cleared on success.
  await type('#openrouter-api-key', TEST_KEY);
  await click('키 저장');
  await until(
    () =>
      js(
        `document.querySelector('#openrouter-api-key').value === '' && [...document.querySelectorAll('button')].some((b) => b.textContent === '연결 확인' && !b.disabled)`,
      ),
    'key saved and input cleared',
  );

  // 4. The key must never be readable from the renderer, nor stored in clear text.
  const publicSettings = await js('window.electronAPI.getSettingInfo()');
  assert.equal(publicSettings.hasOpenRouterKey, true);
  assert.equal(
    JSON.stringify(publicSettings).includes(TEST_KEY),
    false,
    'the key must not be exposed through getSettingInfo',
  );
  const encrypted = await fs.readFile(path.join(root, 'app-data', 'openrouter-key.enc'));
  assert.equal(
    encrypted.includes(TEST_KEY),
    false,
    'the key must not be stored in clear text on disk',
  );

  // 5. Connection check.
  await click('연결 확인');
  await until(() => js(`document.body.textContent.includes('연결 확인 완료')`), 'key checked');
  assert.ok(keyCalls >= 1, 'the connection check must reach the /key endpoint');

  // 6. Both paid recommendation groups offer three models each.
  assert.deepEqual(
    await js(
      `['추천 모델 (유료 · 성능)', '추천 모델 (유료 · 가성비)'].map((title) => [...document.querySelectorAll('h4')].find((h) => h.textContent === title)?.parentElement.querySelectorAll('button[aria-label]').length)`,
    ),
    [3, 3],
    'each paid recommendation group must offer three models',
  );
  await js(`document.querySelector('button[aria-label="upstage/solar-mini4 선택"]').click()`);
  await until(
    () =>
      js(
        `document.querySelector('button[aria-label="upstage/solar-mini4 선택"]')?.textContent.trim() === '선택됨'`,
      ),
    'paid recommendation selected',
  );
  assert.equal((await service.getSettingInfo()).openRouterModel, 'upstage/solar-mini4');
  assert.equal(chatCalls, 0, 'selecting a model must not generate anything');

  // 7. Search the catalogue and pick a model by id.
  await js(`(() => {
    const section = [...document.querySelectorAll('section')]
      .find((element) => element.querySelector('h3')?.textContent === 'AI 모델 설정');
    const label = [...section.querySelectorAll('label')]
      .find((element) => element.textContent === 'LLM 모델');
    const input = document.getElementById(label.htmlFor);
    input.focus();
    input.click();
  })()`);
  insertText('test/remote');
  await until(
    () =>
      js(
        `document.querySelectorAll('[role="listbox"][aria-label="LLM 모델"] [role="option"]').length === 1`,
      ),
    'model search filters to one result',
  );
  await click('Test Remote Model');
  await until(
    async () => (await service.getSettingInfo()).openRouterModel === 'test/remote-model',
    'searched model persisted',
  );
  await until(
    () =>
      js(
        `document.querySelector('input[role="combobox"]')?.value === 'Test Remote Model' && document.body.textContent.includes('100만 토큰당 입력 $1.00')`,
      ),
    'selected model and its pricing are shown',
  );
  await shot('02-model-selected-with-pricing');

  // 8. Usage reporting: OpenRouter's own figures plus Groomi's local counters.
  const usage = await js('window.electronAPI.getOpenRouterUsage()');
  assert.equal(usage.key.remainingCredits, 8.75);
  await record('03-usage.json', usage);
  await until(
    () =>
      js(
        `document.querySelector('section[aria-label="OpenRouter 사용량"]')?.textContent.includes('$8.7500')`,
      ),
    'remaining credits rendered',
  );
  await click('사용량 새로고침');
  await shot('04-usage-panel');

  // 9. A backup must not carry the key out of the app.
  const backup = await service.backupWorkspace(root);
  await assert.rejects(
    fs.access(path.join(backup.path, 'openrouter-key.enc')),
    'the encrypted key must be excluded from backups',
  );

  // 10. Delete the key and confirm the file is gone.
  await js(`(() => {
    const section = [...document.querySelectorAll('section')]
      .find((element) => element.querySelector('h3')?.textContent === 'AI 모델 설정');
    const toggle = section.querySelector('button[aria-expanded="false"]');
    if (toggle) toggle.click();
  })()`);
  await click('키 삭제');
  await until(() => js(`document.body.textContent.includes('키 미등록')`), 'key removed');
  await assert.rejects(fs.access(path.join(root, 'app-data', 'openrouter-key.enc')));
  assert.equal(chatCalls, 0, 'nothing in settings may issue a generation request');
  await record('05-final-settings.json', await service.getSettingInfo());
  await shot('05-key-deleted');
};
