// Runs the TLA+ save-safety check over Groomi's manuscript save pipeline.
//
//   node .claude/skills/verify-save-safety/check.mjs            # the real code
//   node .claude/skills/verify-save-safety/check.mjs --self-test # also run the broken variants
//   node .claude/skills/verify-save-safety/check.mjs --mutation NoDrain
//
// Exit 0 means every invariant held for every reachable state within the
// configured bounds. Exit 1 means an invariant was violated; the counterexample
// is printed above the verdict.
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const jar = path.join(here, 'tools', 'tla2tools.jar');
const JAR_URL = 'https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar';

const argv = process.argv.slice(2);
const selfTest = argv.includes('--self-test');
const mutationIndex = argv.indexOf('--mutation');
const mutation = mutationIndex === -1 ? null : argv[mutationIndex + 1];

// TLC needs a JRE. Prefer one on PATH, then JAVA_HOME, then a JetBrains IDE's
// bundled runtime — this repo ships .idea, so WebStorm's JBR is usually present.
async function findJava() {
  const candidates = [];
  if (process.env.JAVA_HOME) {
    candidates.push(path.join(process.env.JAVA_HOME, 'bin', 'java.exe'));
    candidates.push(path.join(process.env.JAVA_HOME, 'bin', 'java'));
  }
  for (const base of ['C:/Program Files/JetBrains', 'C:/Program Files/Android/Android Studio']) {
    const entries = await fs.readdir(base, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isDirectory()) candidates.push(path.join(base, entry.name, 'jbr/bin/java.exe'));
    }
  }
  for (const candidate of candidates) {
    if (
      await fs.access(candidate).then(
        () => true,
        () => false,
      )
    )
      return candidate;
  }
  // Fall back to PATH and let the spawn fail with a clear message if absent.
  return 'java';
}

async function ensureJar() {
  if (
    await fs.access(jar).then(
      () => true,
      () => false,
    )
  )
    return;
  console.log(`tla2tools.jar not found, downloading ${JAR_URL} ...`);
  await fs.mkdir(path.dirname(jar), { recursive: true });
  const response = await fetch(JAR_URL);
  if (!response.ok) {
    throw new Error(
      `Could not download tla2tools.jar (${response.status}). Download it by hand from ${JAR_URL} and save it to ${jar}.`,
    );
  }
  await fs.writeFile(jar, Buffer.from(await response.arrayBuffer()));
  console.log(`Saved ${jar}`);
}

function runTlc(java, config, metadir) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      java,
      [
        '-XX:+UseParallelGC',
        '-cp',
        jar,
        'tlc2.TLC',
        // Deadlock is not a property here: with bounded edits and writes the
        // model legitimately runs out of enabled actions.
        '-deadlock',
        '-nowarning',
        // TLC names its scratch directory by the second, so back-to-back runs
        // collide and one of them silently produces no verdict.
        '-metadir',
        metadir,
        '-config',
        config,
        'SaveSafety.tla',
      ],
      { cwd: here },
    );
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('error', (error) =>
      reject(
        new Error(
          `Could not start java (${error.message}). Install any JRE 11+ and put it on PATH, or set JAVA_HOME.`,
        ),
      ),
    );
    child.on('exit', () => resolve(output));
  });
}

function summarize(output) {
  const violated = output.match(/Invariant (\w+) is violated/);
  const states = output.match(/(\d+) distinct states found/);
  return { violated: violated?.[1] ?? null, states: states?.[1] ?? '?', output };
}

await ensureJar();
const java = await findJava();
console.log(`java: ${java}`);

const runs = [];
if (mutation) {
  runs.push({ label: `mutation ${mutation}`, config: path.join('mutations', `${mutation}.cfg`) });
} else {
  runs.push({ label: 'real code', config: 'SaveSafety.cfg' });
  if (selfTest) {
    runs.push({ label: 'broken variant NoDrain', config: 'mutations/NoDrain.cfg' });
    runs.push({ label: 'broken variant NoRearm', config: 'mutations/NoRearm.cfg' });
  }
}

// A broken variant is only useful if it fails. Expectations are asserted below.
// null means "must hold"; a name means "must be violated, or the check has gone blind".
const expected = {
  'real code': null,
  'broken variant NoDrain': 'NoSilentLoss',
  'broken variant NoRearm': 'QuiescentIsSaved',
};
// An explicit --mutation run asks "does this variant keep the promise?", so a
// violation is the answer and must exit non-zero.
if (mutation) expected[`mutation ${mutation}`] = null;

let failed = false;
for (const [index, run] of runs.entries()) {
  const metadir = path.join(os.tmpdir(), `groomi-tlc-${process.pid}-${index}`);
  let raw;
  try {
    raw = await runTlc(java, run.config, metadir);
  } finally {
    await fs.rm(metadir, { recursive: true, force: true });
  }
  // Neither verdict line means TLC did not get far enough to check anything.
  // Reporting that as "nothing violated" would be a false pass.
  if (!/Invariant \w+ is violated/.test(raw) && !/No error has been found/.test(raw)) {
    console.error(`\n--- ${run.label} ---\n${raw}`);
    throw new Error(`TLC produced no verdict for ${run.label}. Output above.`);
  }
  const result = summarize(raw);
  const want = expected[run.label];
  const ok = want === undefined ? true : result.violated === want;
  console.log(`\n--- ${run.label} (${result.states} distinct states) ---`);
  if (result.violated) {
    console.log(`Invariant violated: ${result.violated}`);
    if (!ok || want === null) {
      console.log(result.output.slice(result.output.indexOf('Error: Invariant')));
    }
  } else {
    console.log('No invariant violated.');
  }
  if (want === undefined) continue;
  if (ok) {
    console.log(
      want === null
        ? 'PASS: every invariant held in every reachable state within the bounds.'
        : `PASS: the broken variant was caught, as it must be (expected ${want}).`,
    );
  } else {
    failed = true;
    console.log(
      want === null
        ? 'FAIL: the real code violated an invariant. Read the counterexample above with /statechart.'
        : `FAIL: the broken variant was NOT caught (expected ${want}). The check has stopped being able to fail — fix the model before trusting a pass.`,
    );
  }
}

process.exitCode = failed ? 1 : 0;
