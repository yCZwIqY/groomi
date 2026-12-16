# AI provider settings

The author chooses where AI runs: local Ollama, or OpenRouter over the network. OpenRouter needs
an API key, which Groomi stores encrypted on disk and never returns to the renderer. The settings
page checks the key, lists recommended and searchable models, shows pricing, and reports both
OpenRouter's own credit figures and Groomi's locally counted tokens, requests and cost.

## Sub-features

- `ai-provider` switches between `Ollama · 로컬` and `OpenRouter · 온라인`.
- `ai-key-store` saves an API key encrypted and clears the input.
- `ai-key-check` verifies the key against OpenRouter and reports the result.
- `ai-key-delete` removes the key and its file.
- `ai-model-recommend` offers paid-performance, paid-value and free recommendation groups.
- `ai-model-search` filters models by ID and persists the selection with its pricing.
- `ai-usage` reports OpenRouter credits alongside Groomi's own token, request and cost counts.
- `ai-output-language` sets the language AI output is written in, separately from the UI language.

## How to get to it (user POV)

- Choose `설정` in the sidebar, then expand the `AI 모델 설정` section.
- Choose `AI 제공자`, then `Ollama · 로컬` or `OpenRouter · 온라인`.
- Type into `OpenRouter API 키` and choose `키 저장`, `연결 확인`, or `키 삭제`.
- Choose a recommendation card under `추천 모델 (유료 · 성능)`, `추천 모델 (유료 · 가성비)`, or the
  free group.
- Type into the `LLM 모델` combobox and choose a result.
- Read the `OpenRouter 사용량` panel; choose `사용량 새로고침`.

## Driving it with the verify-groomi harness

Preconditions:

- Stub `globalThis.fetch` before touching OpenRouter. It must answer three shapes: a `…/models`
  call (no auth header) returning a `data` array of model descriptors with `pricing`,
  `context_length`, `architecture` and `supported_parameters`; a `…/key` call returning `data`
  with `usage`, `limit`, `limit_remaining` and `free_model_daily_requests`; and
  `…/chat/completions` for generation. Assert the `Authorization` header equals
  `Bearer <your test key>` on the authenticated calls. `tests/electron-ui.cjs` has a working stub.
- The baseline has no key and no OpenRouter model. The run's `userData` is disposable, so the
  encrypted key file is created and destroyed inside the temp directory.

**Open the section.** Navigate to settings, expand `AI 모델 설정`, then wait for it to finish
loading — its controls are inert until then.

```js
await js(`document.querySelector('a[href="/setting"]').click()`);
await js(`(() => {
  const section = [...document.querySelectorAll('section')]
    .find((element) => element.querySelector('h3')?.textContent === 'AI 모델 설정');
  section.querySelector('button[aria-expanded]').click();
})()`);
await until(
  () => js(`!document.body.textContent.includes('AI 설정을 불러오는 중입니다.')`),
  'AI settings finished loading',
);
```

**Choose the provider.** Open the `AI 제공자` control by clicking the element its label points at,
then choose the option. Wait for `#openrouter-api-key:not(:disabled)`.

```js
await js(`(() => {
  const section = [...document.querySelectorAll('section')]
    .find((element) => element.querySelector('h3')?.textContent === 'AI 모델 설정');
  const label = [...section.querySelectorAll('label')]
    .find((element) => element.textContent === 'AI 제공자');
  document.getElementById(label.htmlFor).click();
})()`);
await click('OpenRouter · 온라인');
```

**Save a key.** `await type('#openrouter-api-key', 'test-openrouter-ui-key')` then
`await click('키 저장')`. Wait for the input to be cleared **and** `연결 확인` to be enabled.

**Prove the key never reaches the renderer.** Assert `hasOpenRouterKey` is `true`, that the
serialized settings do not contain the key string, and that the encrypted file does not either.
`record` both results.

```js
const publicSettings = await js('window.electronAPI.getSettingInfo()');
assert.equal(publicSettings.hasOpenRouterKey, true);
assert.equal(JSON.stringify(publicSettings).includes('test-openrouter-ui-key'), false);
const encrypted = await fs.readFile(path.join(root, 'app-data', 'openrouter-key.enc'));
assert.equal(encrypted.includes('test-openrouter-ui-key'), false);
```

**Check the connection.** `await click('연결 확인')` and wait for `연결 확인 완료`.

**Select a recommended model.** Each card is `button[aria-label="<model id> 선택"]`; after
clicking, its text becomes `선택됨` and `(await service.getSettingInfo()).openRouterModel` holds
the ID. Assert this made no generation request — selection must not spend money.

**Search a model.** Click the `LLM 모델` combobox, `insertText('<partial id>')`, wait for
`[role="listbox"][aria-label="LLM 모델"] [role="option"]` to filter, then click the option. Wait
on the store for `openRouterModel`, and on the screen for the combobox value and the rendered
pricing line (`100만 토큰당 입력 $<n>`).

**Read usage.** The call below returns `key` (OpenRouter's figures) and `local` (Groomi's
counters: `requests`, `inputTokens`, `outputTokens`, `failedRequests`). The panel is
`section[aria-label="OpenRouter 사용량"]`, and `사용량 새로고침` re-reads it. `record` the object.

```js
const usage = await js('window.electronAPI.getOpenRouterUsage()');
```

**Delete the key.** `await click('키 삭제')`, wait for `키 미등록`, and assert
`<root>/app-data/openrouter-key.enc` no longer exists.

**Proof.** `shot('openrouter-settings')` with the selected model and pricing visible,
`record('setting-info.json', await service.getSettingInfo())`, `record('usage.json', usage)`, and
`shot('key-deleted')`.

## Gotchas

- **The section loads its settings asynchronously.** Until the text
  `AI 설정을 불러오는 중입니다.` disappears, the provider control does nothing when clicked and
  `OpenRouter · 온라인` is not in the DOM at all. Wait for it before driving anything here.
- **After `키 삭제` the usage panel logs `GROOMI_ERROR:KEY_READ_FAILED` in the main process.**
  That is expected — the panel refetches with no key. It is a main-process log, not a renderer
  error, so it does not fail a run; do not chase it.
- **Never use a real OpenRouter key.** Every journey here runs against a stubbed
  `globalThis.fetch`. A real key would spend real credits and would land in the evidence
  directory.
- The `…/models` call is made without an `Authorization` header. A stub that asserts auth on
  every request will fail on model listing — check the URL first, as `tests/electron-ui.cjs` does.
- Selecting a model must make zero `…/chat/completions` calls. Count requests in the stub and
  assert the count, or a regression that generates on selection will pass unnoticed.
- The key input is cleared on save by design. Asserting the input still holds the key is
  asserting a security bug.
- `service.backupWorkspace()` deliberately excludes `openrouter-key.enc`. A backup journey must
  assert the file is **absent** from the backup.
- Expand/collapse state matters: a section's controls are `hidden` while its toggle reads
  `aria-expanded="false"`, and clicking a hidden control silently does nothing. Check
  `aria-expanded` before driving anything inside a section.
- Switching the UI language re-labels these controls, including `aria-label`s —
  `select[aria-label="언어"]` becomes `select[aria-label="Language"]`. The AI **output** language
  is a separate setting and changing one does not change the other.
- `../scenarios/ai-provider-settings.cjs` is this journey end to end, including the backup
  exclusion check.
- The recommendation groups are computed from the model list the stub returns. Assert group sizes
  only against a fixture you control, or the assertion tracks OpenRouter's real catalogue.
