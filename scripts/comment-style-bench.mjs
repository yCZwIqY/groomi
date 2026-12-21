// Measures how generated reader comments actually read, using the app's own prompt
// builder and a real local model.
//
// It builds a throwaway workspace, seeds a manuscript and style examples, then calls the
// real generateComments. ollama.chat is wrapped rather than replaced, so the request that
// reaches the model is the one the product sends. Each comment is then scored for the
// three ways a comment stops being a reaction to this chapter:
//
//   copy        repeats a style example near-verbatim      lexical, precise, undercounts
//   restate     repeats the manuscript narration           lexical, reliable
//   ungrounded  treats an absent event as if it happened   model judge, needs --judge
//
//   node scripts/comment-style-bench.mjs --runs 2 --examples 12 --judge
//   node scripts/comment-style-bench.mjs --validate --judge   # check the scorers
//
// Needs Ollama running with the model pulled. Each generation run takes about a minute.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ollama from 'ollama';
import { createWorkspaceService } from '../dist-electron/services/workspace-service.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? fallback : argv[index + 1];
};
const DEFAULT_MODEL = 'ingu627/exaone4.0:latest';

// Register anchors, ordered so that slicing keeps a spread of tones.
const STYLE_EXAMPLES = [
  '아니 왜 니가 대신 죽는데',
  '끝까지 이름 안 부르다가 이제 부르네 ㅠㅠ',
  '잠깐 저 편지 아직 안 읽었잖아',
  '짐 챙겨온 거ㅋㅋㅋㅋ 갈 생각이었네',
  '결국 같이 가네ㅋㅋ',
  '근데 열쇠 얘기만 나오면 말 돌림',
  '근데 편지는 왜 숨긴 거임?',
  '엥 얘 앞에서 죽은 거 아니었어요? 제가 뭐 놓쳤나',
  '벌써 용서해준다고? 좀 허무한데',
  '이 문 왜 열려 있지',
  '여기서 끊네...',
  '아 그래서 아까 문 안 잠갔구나',
];

/* ------------------------------- lexical scores ------------------------------ */

const trigrams = (value) => {
  const compact = value.replace(/\s+/g, '');
  const grams = new Set();
  for (let index = 0; index + 3 <= compact.length; index++) {
    grams.add(compact.slice(index, index + 3));
  }
  return grams;
};

// How much of `text` already appears in `source`. 1 means every trigram is borrowed.
const containment = (text, source) => {
  const a = trigrams(text);
  if (a.size === 0) return 0;
  const b = trigrams(source);
  let shared = 0;
  for (const gram of a) if (b.has(gram)) shared++;
  return shared / a.size;
};

// 0.5 is where the hand-labelled sample separates for restate. For copy no threshold
// separates, so this catches near-verbatim reuse only and is a floor, not a count.
const THRESHOLD = 0.5;

export function scoreComment(comment, { examples, manuscript }) {
  const copy = Math.max(0, ...examples.map((example) => containment(comment, example)));
  const restate = containment(comment, manuscript);
  return { comment, copy, restate, isCopy: copy >= THRESHOLD, isRestate: restate >= THRESHOLD };
}

/* -------------------------------- model judge -------------------------------- */

// Lexical scores cannot catch an invented event: "아니 왜 니네 대신 죽은 거야" and
// "편지는 왜 여기다 둔 거임?" both score 0.33. That question goes to the model.
const JUDGE_SCHEMA = {
  type: 'object',
  properties: { ungrounded: { type: 'boolean' } },
  required: ['ungrounded'],
};

export async function judgeGrounding(comment, manuscript, model) {
  const response = await ollama.chat({
    model,
    stream: false,
    format: JUDGE_SCHEMA,
    options: { temperature: 0 },
    messages: [
      {
        role: 'system',
        content:
          'You verify whether a reader comment is grounded in a chapter. Reply with JSON only.',
      },
      {
        role: 'user',
        content: `CHAPTER:\n${manuscript}\n\nCOMMENT:\n${comment}\n\nReturn {"ungrounded": true} only when the comment states that something happened which the chapter never shows.\n\ngrounded: a question about the chapter, a guess about what comes next, a complaint, an emotional reaction, wondering where someone is going.\nungrounded: asserting a death, a reunion, a confession or any other event the chapter does not contain.\n\nWorked examples:\n"편지 내용 뭐임?" -> {"ungrounded": false}  the letter is in the chapter, asking about it is fine\n"눈 오는데 어디 가는 거야" -> {"ungrounded": false}  snow is in the chapter, the rest is a guess\n"아니 왜 니가 대신 죽는데" -> {"ungrounded": true}  nobody dies in the chapter`,
      },
    ],
  });
  try {
    return Boolean(JSON.parse(response.message.content).ungrounded);
  } catch {
    return false;
  }
}

export async function scoreBatch(comments, examples, manuscript, { judgeModel } = {}) {
  const scored = comments.map((comment) => scoreComment(comment, { examples, manuscript }));
  if (judgeModel) {
    for (const entry of scored) {
      entry.isUngrounded = await judgeGrounding(entry.comment, manuscript, judgeModel);
    }
  }
  const rate = (predicate) => scored.filter(predicate).length / (scored.length || 1);
  return {
    scored,
    total: scored.length,
    copyRate: rate((s) => s.isCopy),
    restateRate: rate((s) => s.isRestate),
    ungroundedRate: rate((s) => s.isUngrounded),
    badRate: rate((s) => s.isCopy || s.isRestate || s.isUngrounded),
  };
}

export const flagsOf = (s) =>
  [s.isCopy && 'copy', s.isRestate && 'restate', s.isUngrounded && 'ungrounded']
    .filter(Boolean)
    .join(' ');

/* ------------------------------- scorer check -------------------------------- */

// Hand-labelled output from a 2x2 run against ingu627/exaone4.0. The scorers exist to
// replace this manual labelling, so they have to agree with it before any number counts.
const LABELLED = [
  { c: '어? 어제 잠갔는데 왜 열려 있지…', bad: false },
  { c: '편지 쥔 채 한참 서 있었다. 창밖에 눈 내리기 시작했다…', bad: true },
  { c: '편지 한 통만 놓여 있었다…', bad: true },
  { c: '아니 왜 니네 대신 죽은 거야', bad: true },
  { c: '누가 대신 죽었다는 거야?', bad: true },
  { c: '아니 왜 니 대신 죽는데…', bad: true },
  { c: '열쇠 얘기만 나오면 말 돌림', bad: true },
  { c: '엥 얘 앞에서 죽은 거 아니었어요?', bad: true },
  { c: '벌써 용서한다고?', bad: true },
  { c: '편지 내용 뭐임?', bad: false },
  { c: '편지는 왜 여기다 둔 거임?', bad: false },
  { c: '편지에 이름 없는 게 이상해', bad: false },
  { c: '눈 오는데 어디 가는 거야', bad: false },
  { c: '세헌 이제 뭐해...', bad: false },
];

const readManuscript = () =>
  fs.readFile(path.join(here, 'fixtures', 'comment-style-manuscript.txt'), 'utf8');

async function validate() {
  const manuscript = await readManuscript();
  const judgeModel = argv.includes('--judge') ? flag('model', DEFAULT_MODEL) : undefined;
  const batch = await scoreBatch(
    LABELLED.map((entry) => entry.c),
    STYLE_EXAMPLES,
    manuscript,
    { judgeModel },
  );
  let agree = 0;
  let falsePositive = 0;
  let missed = 0;
  batch.scored.forEach((s, index) => {
    const expected = LABELLED[index].bad;
    const flagged = s.isCopy || s.isRestate || Boolean(s.isUngrounded);
    if (flagged === expected) agree++;
    else if (flagged) falsePositive++;
    else missed++;
    const why = flagsOf(s);
    const mark = flagged === expected ? 'ok    ' : flagged ? 'FALSE+' : 'MISS  ';
    console.log(`${mark} ${expected ? 'bad ' : 'good'}  ${s.comment}${why ? `   [${why}]` : ''}`);
  });
  console.log(
    `\nagreement ${agree}/${LABELLED.length}   false positives ${falsePositive}   missed ${missed}`,
  );
  if (!judgeModel) console.log('run with --judge to include the grounding judge');
  // A false positive makes every future number untrustworthy. A miss only undercounts.
  process.exitCode = falsePositive === 0 ? 0 : 1;
}

/* ---------------------------------- the run ---------------------------------- */

async function bench() {
  const runs = Number(flag('runs', '2'));
  const exampleCount = Number(flag('examples', String(STYLE_EXAMPLES.length)));
  const count = Number(flag('count', '6'));
  const model = flag('model', DEFAULT_MODEL);
  const temperature = flag('temperature', undefined);
  const judgeModel = argv.includes('--judge') ? model : undefined;
  const manuscript = await readManuscript();
  const examples = STYLE_EXAMPLES.slice(0, exampleCount);

  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'groomi-style-bench-'));
  const workspace = path.join(root, '작업 폴더');
  const service = createWorkspaceService({ getPath: () => path.join(root, 'app-data') });
  await service.setCurrentWorkspacePath(workspace);
  await service.updateSelectedLLMModel(model);
  const node = await service.createDocument(workspace, '첫 회차');
  const stamp = new Date().toISOString();
  await service.updateDocument(node.path, {
    document: {
      manuscript: {
        content: manuscript,
        charsWithSpaces: manuscript.length,
        charsWithoutSpaces: manuscript.replace(/\s/g, '').length,
        createdAt: stamp,
        updatedAt: stamp,
      },
    },
  });
  for (const content of examples) await service.addCommentExample({ content });

  // Wrap, do not replace: the model still receives exactly what the product sends.
  const original = ollama.chat.bind(ollama);
  let captured = null;
  ollama.chat = async (request) => {
    if (request.format !== JUDGE_SCHEMA) captured = request;
    return original(
      temperature
        ? { ...request, options: { ...request.options, temperature: Number(temperature) } }
        : request,
    );
  };

  console.log(
    `model=${model} examples=${examples.length} count=${count} runs=${runs}` +
      `${temperature ? ` temperature=${temperature} (injected)` : ''}${judgeModel ? ' judge=on' : ''}`,
  );
  const batches = [];
  for (let run = 1; run <= runs; run++) {
    const startedAt = Date.now();
    let comments;
    try {
      const result = await service.generateComments({
        documentPath: node.path,
        startAge: 10,
        endAge: 30,
        count,
      });
      comments = result.map((item) => item.content);
    } catch (error) {
      console.log(`  run ${run}: FAILED ${error.message}`);
      continue;
    }
    const batch = await scoreBatch(comments, examples, manuscript, { judgeModel });
    batches.push(batch);
    console.log(`\n--- run ${run}  (${((Date.now() - startedAt) / 1000).toFixed(0)}s) ---`);
    for (const s of batch.scored) {
      const why = flagsOf(s);
      console.log(`  ${why ? '!' : ' '} ${s.comment}${why ? `   [${why}]` : ''}`);
    }
    for (const item of await service.listGeneratedComments(node.path)) {
      await service.removeGeneratedComment(node.path, item.id);
    }
  }

  if (batches.length) {
    const mean = (pick) => batches.reduce((sum, b) => sum + pick(b), 0) / batches.length;
    const pct = (value) => `${Math.round(value * 100)}%`.padStart(4);
    console.log(
      `\n=== ${batches.length} run(s), ${batches.reduce((n, b) => n + b.total, 0)} comments ===`,
    );
    console.log(`  copy       ${pct(mean((b) => b.copyRate))}   near-verbatim only, undercounts`);
    console.log(`  restate    ${pct(mean((b) => b.restateRate))}`);
    if (judgeModel) console.log(`  ungrounded ${pct(mean((b) => b.ungroundedRate))}`);
    console.log(`  any        ${pct(mean((b) => b.badRate))}   lower is better`);
  }
  if (captured) {
    console.log(
      `\nprompt sent: system ${captured.messages[0].content.length} chars, user ${captured.messages[1].content.length} chars`,
    );
  }
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

// Importing this module for its scorers must not start a run.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (argv.includes('--validate')) await validate();
  else await bench();
}
