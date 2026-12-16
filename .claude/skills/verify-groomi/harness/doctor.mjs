// Read-only pre-flight check: is this checkout worth driving?
// Groomi has no long-lived server, so "the instance" is the built checkout that
// every scenario boots from. Exits 0 when healthy, 1 with the failing checks.
//
//   node .claude/skills/verify-groomi/harness/doctor.mjs
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const checks = [];
const ok = (name, detail) => checks.push({ ok: true, name, detail });
const bad = (name, detail) => checks.push({ ok: false, name, detail });

async function newestMtime(directory) {
  let newest = 0;
  const walk = async (current) => {
    const entries = await fs.readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else {
        const stat = await fs.stat(full).catch(() => null);
        if (stat && stat.mtimeMs > newest) newest = stat.mtimeMs;
      }
    }
  };
  await walk(directory);
  return newest;
}

async function mtime(file) {
  const stat = await fs.stat(path.join(projectRoot, file)).catch(() => null);
  return stat?.mtimeMs ?? 0;
}

// 1. The Electron binary the scenarios spawn.
try {
  const require = createRequire(import.meta.url);
  const binary = require(path.join(projectRoot, 'node_modules', 'electron'));
  await fs.access(binary);
  const version = JSON.parse(
    await fs.readFile(path.join(projectRoot, 'node_modules', 'electron', 'package.json'), 'utf8'),
  ).version;
  ok('electron binary', `v${version} at ${binary}`);
} catch (error) {
  bad('electron binary', `missing — run pnpm install (${error.message})`);
}

// 2. Compiled main process. Scenarios import services straight out of dist-electron.
for (const artifact of [
  'dist-electron/main.js',
  'dist-electron/preload.cjs',
  'dist-electron/renderer-protocol.js',
  'dist-electron/services/workspace-service.js',
  'dist-electron/ipc/index.js',
]) {
  const stamp = await mtime(artifact);
  if (stamp) ok(artifact, new Date(stamp).toISOString());
  else bad(artifact, 'missing — run pnpm build');
}

// 3. Renderer bundle served over app://groomi/.
const clientIndex = await mtime('build/client/index.html');
if (clientIndex) ok('build/client/index.html', new Date(clientIndex).toISOString());
else bad('build/client/index.html', 'missing — run pnpm build');

// 4. Generated licence notices, loaded by the settings licence modal.
const licences = await fs.readdir(path.join(projectRoot, 'public', 'licenses')).catch(() => []);
if (licences.length) ok('public/licenses', `${licences.length} entries`);
else bad('public/licenses', 'missing — run pnpm licenses:generate');

// 5. Staleness. A build older than its sources teaches wrong results.
const electronSources = await newestMtime(path.join(projectRoot, 'electron'));
const mainStamp = await mtime('dist-electron/main.js');
if (mainStamp >= electronSources) ok('dist-electron freshness', 'newer than electron/');
else
  bad(
    'dist-electron freshness',
    `electron/ changed ${new Date(electronSources).toISOString()} after the last compile — run pnpm electron:build`,
  );

const appSources = await newestMtime(path.join(projectRoot, 'app'));
if (clientIndex >= appSources) ok('build/client freshness', 'newer than app/');
else
  bad(
    'build/client freshness',
    `app/ changed ${new Date(appSources).toISOString()} after the last build — run pnpm build`,
  );

const failures = checks.filter((check) => !check.ok);
for (const check of checks)
  console.log(`${check.ok ? 'ok  ' : 'FAIL'}  ${check.name}: ${check.detail}`);
console.log(
  failures.length ? `\n${failures.length} check(s) failed.` : '\nHealthy. Safe to drive.',
);
process.exitCode = failures.length ? 1 : 0;
