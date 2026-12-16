// Electron main-process bootstrap for Groomi verification scenarios.
// Boots the real app against a disposable workspace, then hands a driving
// context to the scenario module named by GROOMI_VERIFY_SCENARIO.
// Mirrors the proven setup in tests/electron-ui.cjs.
const { app, BrowserWindow, protocol, ipcMain } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');

const appRoot = process.env.GROOMI_APP_ROOT;
const evidenceDir = process.env.GROOMI_VERIFY_EVIDENCE;
const scenarioPath = process.env.GROOMI_VERIFY_SCENARIO;
const root = process.env.GROOMI_TEST_DIR;
const load = (file) => import(pathToFileURL(path.join(appRoot, 'dist-electron', file)).href);

// Must run before app ready, exactly as the product does.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { secure: true, standard: true, supportFetchAPI: true } },
]);

let window;
const rendererErrors = [];
const captured = [];

const js = (expression) => window.webContents.executeJavaScript(expression);

async function until(check, description, timeout = 15000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch (error) {
      last = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(`Timed out waiting for ${description}${last ? `: ${last.message}` : ''}`);
}

async function click(label) {
  const result = await js(`(() => {
    const wanted = ${JSON.stringify(label)};
    const target = [...document.querySelectorAll('button, a, div.truncate')].find((element) =>
      element.textContent.trim() === wanted ||
      (element.getAttribute('role') === 'option' && element.firstElementChild?.textContent.trim() === wanted));
    if (!target) return { missing: wanted, body: document.body.textContent.slice(0, 2000) };
    target.click();
    return { clicked: true };
  })()`);
  assert.ok(result.clicked, `No control labelled "${label}". Visible text: ${result.body}`);
}

// Every AI action button starts disabled while useAiStatus runs its first check,
// and clicking a disabled button silently does nothing. Always go through this
// for 저장, 댓글 생성, 회차 정보 생성 and 원고 리뷰 생성.
async function clickEnabled(label, timeout = 15000) {
  await until(
    () =>
      js(
        `[...document.querySelectorAll('button')].some((button) => button.textContent.trim() === ${JSON.stringify(label)} && !button.disabled)`,
      ),
    `button "${label}" to become enabled`,
    timeout,
  );
  await click(label);
}

async function edit(content, editorIndex = 0) {
  await js(`(() => {
    const editor = document.querySelectorAll('[contenteditable="true"]')[${editorIndex}];
    if (!editor) throw new Error('No editor at index ${editorIndex}');
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  })()`);
  window.webContents.insertText(content);
  await until(
    () =>
      js(
        `document.querySelectorAll('[contenteditable="true"]')[${editorIndex}]?.textContent === ${JSON.stringify(content)}`,
      ),
    `editor ${editorIndex} to contain the typed text`,
  );
}

async function type(selector, text) {
  await js(`document.querySelector(${JSON.stringify(selector)}).focus()`);
  window.webContents.insertText(text);
}

// Screenshots land outside the disposable workspace so cleanup cannot eat the proof.
async function shot(name) {
  await js('document.fonts.ready.then(() => true)');
  await js(
    `Promise.all([...document.images].map((image) => image.decode().catch(() => {}))).then(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))`,
  );
  await new Promise((resolve) => setTimeout(resolve, 400));
  await fs.mkdir(evidenceDir, { recursive: true });
  const file = path.join(evidenceDir, `${name}.png`);
  await fs.writeFile(file, (await window.webContents.capturePage()).toPNG());
  captured.push(file);
  console.log(`EVIDENCE: ${file}`);
  return file;
}

// Writes any text proof (DB readback, service state, transcript) next to the screenshots.
async function record(name, contents) {
  await fs.mkdir(evidenceDir, { recursive: true });
  const file = path.join(evidenceDir, name);
  await fs.writeFile(
    file,
    typeof contents === 'string' ? contents : JSON.stringify(contents, null, 2),
  );
  captured.push(file);
  console.log(`EVIDENCE: ${file}`);
  return file;
}

app
  .whenReady()
  .then(async () => {
    app.setPath('userData', path.join(root, 'app-data'));
    // The harness lives outside the app, while product assets live at the repository root.
    app.getAppPath = () => appRoot;

    const { createWorkspaceService } = await load('services/workspace-service.js');
    const { secureHandle } = await load('ipc/ipc-guards.js');
    const service = createWorkspaceService(app);
    const workspace = path.join(root, 'workspace');
    await service.setCurrentWorkspacePath(workspace);
    await service.updateSelectedLLMModel('verify-local-model');

    const seededText = (content) => ({
      content,
      charsWithSpaces: content.length,
      charsWithoutSpaces: content.length,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const first = await service.createDocument(workspace, '첫 회차');
    const second = await service.createDocument(workspace, '두 번째 회차');
    await service.updateDocument(first.path, {
      document: {
        draft: seededText('<p>기존에 저장된 초안</p>'),
        manuscript: seededText('<p>기존에 저장된 원고</p>'),
      },
    });

    const { registerIpcHandlers } = await load('ipc/index.js');
    registerIpcHandlers(app);

    // Replace an IPC channel for the duration of the scenario.
    const stub = (channel, handler) => {
      ipcMain.removeHandler(channel);
      secureHandle(channel, handler);
    };
    // Real Ollama is not required: the scenario decides what the AI layer returns.
    stub('ollama:is-running', async () => true);

    const { registerRendererProtocol } = await load('renderer-protocol.js');
    registerRendererProtocol();

    window = new BrowserWindow({
      show: process.env.GROOMI_VERIFY_SHOW === '1',
      width: Number(process.env.GROOMI_VERIFY_WIDTH || 1280),
      height: Number(process.env.GROOMI_VERIFY_HEIGHT || 900),
      webPreferences: {
        preload: path.join(appRoot, 'dist-electron', 'preload.cjs'),
        contextIsolation: true,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    window.webContents.on('console-message', (event) => {
      if (event.level === 'error' || event.level === 3) rendererErrors.push(event.message);
    });

    await window.loadURL('app://groomi/');
    // Ready means the workspace is hydrated and usable, not merely that a window exists.
    await until(
      () =>
        js(
          `location.pathname === '/workroom' && !!document.querySelector('h1') && document.body.textContent.includes('첫 회차') && !document.body.textContent.includes('워크스페이스를 불러오는 중입니다.')`,
        ),
      'workroom hydration',
    );
    console.log('READY: groomi workroom hydrated');

    const scenario = require(scenarioPath);
    await scenario({
      app,
      window,
      service,
      workspace,
      root,
      evidenceDir,
      documents: { first, second },
      rendererErrors,
      load,
      js,
      until,
      click,
      clickEnabled,
      edit,
      type,
      shot,
      record,
      stub,
      assert,
      seededText,
      insertText: (text) => window.webContents.insertText(text),
    });

    const unexpected = rendererErrors.filter(
      (message) => !message.includes('Electron Security Warning'),
    );
    assert.deepEqual(unexpected, [], 'renderer logged errors');
    console.log('PASS: scenario completed with no renderer errors');
    if (captured.length === 0) {
      throw new Error('Scenario captured no evidence. Call shot() or record() before returning.');
    }
  })
  .then(() => finish(0))
  .catch(async (error) => {
    console.error('FAIL:', error?.stack || error);
    if (rendererErrors.length) console.error('Renderer errors:', rendererErrors);
    if (window && !window.isDestroyed()) {
      try {
        await fs.mkdir(evidenceDir, { recursive: true });
        const file = path.join(evidenceDir, 'failure.png');
        await fs.writeFile(file, (await window.webContents.capturePage()).toPNG());
        console.error(`EVIDENCE: ${file}`);
      } catch {
        // A screenshot of a dead window is not worth masking the real failure.
      }
    }
    await finish(1);
  });

async function finish(code) {
  try {
    if (window && !window.isDestroyed()) window.destroy();
    app.emit('before-quit', { preventDefault() {} });
    // Let in-flight workspace writes drain so cleanup does not race a save.
    const { serializeWorkspaceOperation } = await load('services/workspace-operation.js');
    await serializeWorkspaceOperation(async () => {});
  } catch (error) {
    console.error('Teardown warning:', error?.message || error);
  }
  app.exit(code);
}

app.on('window-all-closed', () => {});
