// Launches one Groomi verification scenario in its own Electron instance and
// disposable workspace, then removes the workspace but never the evidence.
//
//   node .claude/skills/verify-groomi/harness/drive.mjs <scenario.cjs> [options]
//
//   --evidence <dir>   where proof is written (default release/verify/<scenario>)
//   --width  <px>      window width  (default 1280)
//   --height <px>      window height (default 900)
//   --show             show the window instead of running it offscreen
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import electron from 'electron';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, '../../../..');
const argv = process.argv.slice(2);
const target = argv.find((argument) => !argument.startsWith('--'));
if (!target) {
  console.error('usage: node .claude/skills/verify-groomi/harness/drive.mjs <scenario.cjs>');
  process.exit(2);
}
const flag = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? fallback : argv[index + 1];
};

const scenarioPath = path.resolve(projectRoot, target);
await fs.access(scenarioPath);
const scenarioName = path.basename(scenarioPath).replace(/\.c?js$/, '');
const evidenceDir = path.resolve(
  projectRoot,
  flag('evidence', path.join('release', 'verify', scenarioName)),
);

// A stale evidence directory would let a previous run's artifacts pose as this run's proof.
await fs.rm(evidenceDir, { recursive: true, force: true });
await fs.mkdir(evidenceDir, { recursive: true });

const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'groomi-verify-'));
console.log(`scenario:  ${scenarioPath}`);
console.log(`workspace: ${workspaceRoot} (removed on exit)`);
console.log(`evidence:  ${evidenceDir} (kept)`);

let code = 1;
try {
  code = await new Promise((resolve, reject) => {
    const child = spawn(electron, [path.join(here, 'boot.cjs')], {
      cwd: projectRoot,
      stdio: 'inherit',
      windowsHide: true,
      env: {
        ...process.env,
        GROOMI_APP_ROOT: projectRoot,
        GROOMI_TEST_DIR: workspaceRoot,
        GROOMI_VERIFY_SCENARIO: scenarioPath,
        GROOMI_VERIFY_EVIDENCE: evidenceDir,
        GROOMI_VERIFY_WIDTH: flag('width', '1280'),
        GROOMI_VERIFY_HEIGHT: flag('height', '900'),
        GROOMI_VERIFY_SHOW: argv.includes('--show') ? '1' : '0',
      },
    });
    child.on('error', reject);
    child.on('exit', (result) => resolve(result ?? 1));
  });
} finally {
  // Chromium releases its profile files only after the Electron process exits.
  await fs.rm(workspaceRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  const kept = await fs.readdir(evidenceDir).catch(() => []);
  console.log(`evidence kept in ${evidenceDir}: ${kept.join(', ') || '(none)'}`);
}
process.exitCode = code;
