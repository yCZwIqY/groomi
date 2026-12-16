---
name: verify-save-safety
description: Formally check Groomi's promise that an author's typed manuscript text is never silently lost. Model-checks the save pipeline in use-document-save.ts and pending-document.ts with TLA+/TLC over every interleaving of typing, debounced autosave, manual save, chapter switch, route change, window close, AI-generation flush, and IPC failure. Use before and after any change to the save hook, the pending-document flush, the debounce effect, the navigation blocker, or the beforeunload handler.
---

# Verify save safety

## The promise, in one sentence

Groomi must never let an author's typed words disappear without telling them.

## The harm, in one sentence

A web-novel author loses a chapter they wrote and only finds out later, when the text they
remember writing is not there — the worst possible failure for a manuscript app, and one that
no amount of apologising repairs.

## What is verified

A TLA+ model of the save pipeline, checked exhaustively by TLC over **every reachable
interleaving** of these events within the bounds below:

- the author types (`setDraft` / `setManuscript`, which also call `clearSaveError()`)
- the 1000 ms debounce fires
- the author presses 저장
- a chapter switch or route change is blocked and flushed (`useBlocker`)
- the window is closed (`beforeunload`)
- `flushPendingDocument()` runs ahead of AI generation or a workspace operation
- the `document:update` IPC succeeds
- the `document:update` IPC fails

Three invariants:

| Invariant          | In plain words                                                                                                                                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NoSilentLoss`     | Nothing that waited on a save is ever allowed to proceed — navigate away, close the window, or feed text to the AI — while the file on disk is still behind what the author typed.                          |
| `QuiescentIsSaved` | Whenever the app comes to rest, either everything typed is on disk, or the 저장 실패 indicator is showing. There is no third outcome where text lives only in memory and the author believes it was saved.  |
| `MirrorTracksDisk` | `saved.current` never diverges from the file on disk. `hasChanges()` and the `dirty` flag both compare against that mirror rather than against disk, so the navigation blocker is only sound if this holds. |

## Current result

**Pass.** At the time of the sync commit below, all three invariants hold in all 3501 reachable
states. No finding to report against the current code.

## How to run it

One command, from the repository root. It takes about a second.

```bash
node .claude/skills/verify-save-safety/check.mjs
```

Exit `0` means every invariant held in every reachable state within the bounds. Exit `1` means
an invariant was violated and the counterexample is printed above the verdict.

Use `--self-test` to also run the two deliberately broken variants and confirm the check is
still capable of failing:

```bash
node .claude/skills/verify-save-safety/check.mjs --self-test
```

Requirements: Node (already required by this repo) and any JRE 11 or newer. `check.mjs` finds
java on `PATH`, then `JAVA_HOME`, then a JetBrains IDE's bundled runtime — this repo ships
`.idea`, so WebStorm's JBR is usually enough and nothing needs installing. On first run it
downloads `tla2tools.jar` (TLA+ 1.7.4, about 2 MB) into `tools/`, which is gitignored.

## How to read a result

**Read every TLC result with the pstack `/statechart` skill.** On a violation it renders the
counterexample as its shortest path in plain words; on a pass it draws how the system moves
between states. Do not try to read raw TLC output by hand.

A counterexample is a numbered list of states. Each transition names the action that fired —
`Type`, `TimerFire`, `ManualSave`, `Request`, `LoopCheck`, `WriteOk`, `WriteFail` — and each of
those maps to a specific place in the code, listed in the comments inside `SaveSafety.tla`.

### Telling a real bug from a modeling error

When the check fails, ask these in order before touching product code:

1. **Does the counterexample's action sequence correspond to something a user can actually
   cause?** If it requires the author to type at a moment the real event loop cannot deliver
   input, it is a modeling error. The model treats each resolved promise callback as atomic with
   its continuation, because in the real renderer those run as microtasks with no chance for a
   DOM input event to interleave. If a counterexample depends on input arriving there, the model
   is too permissive.
2. **Does every state in the trace match what the code would hold?** Compare against the
   variable comments in `SaveSafety.tla`, which cite line numbers.
3. **Only then treat it as a finding.** Report the counterexample in the code's terms. Do not
   weaken an invariant or add a guard to the model to make it pass — that converts a real bug
   into a silent one, which is exactly the failure this skill exists to prevent.

## When a change is intended

The model is written by hand; nothing derives it from the TypeScript. That bridge is your
responsibility:

1. Decide which model action your change affects. The mapping is in the comments in
   `SaveSafety.tla` — for example the drain loop at `use-document-save.ts:46-49` is `LoopCheck`,
   and the debounce at `use-document-save.ts:119-125` is the `timer` variable.
2. Edit that action to describe the new behavior.
3. Re-run with `--self-test`. If a broken variant stops being caught, the model has drifted into
   something that cannot fail — fix it before trusting any pass.
4. Move the sync commit below forward **only after** confirming the model describes the code at
   the new commit.

If your change introduces an event the model has no action for — a second concurrent document, a
save queue, a retry timer — add the action rather than assuming the existing ones cover it. A
pass only covers what the model represents.

## The broken variants

A check that has never failed proves nothing. Two mutations live in `mutations/`, each selected
by the `Mutation` constant and each corresponding to a one-line regression in the real code.
`--self-test` asserts that each one is still caught.

| Variant   | The code change it models                                                                                                            | Invariant it must break |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| `NoDrain` | `use-document-save.ts:46` — the `while` that re-reads `current.current` rewritten as an `if`, so only the first snapshot is written. | `NoSilentLoss`          |
| `NoRearm` | `use-document-save.ts:125` — `props.draft` dropped from the debounce effect's dependency array, so new input never arms autosave.    | `QuiescentIsSaved`      |

`NoDrain`'s counterexample is worth reading once, because it is the exact scenario the drain
loop exists to prevent: the author types, switches chapter, the save snapshots the text, **the
author types again while the IPC is in flight**, the first write lands, and the loop exits
without re-checking — so navigation proceeds and the second edit is gone.

## Coverage record

| Covered                                                                       | What the model represents                                                                                                                          |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/features/manuscript/document-content/hooks/use-document-save.ts`         | Whole file: `save()`, the drain loop, `hasChanges()`, the debounce effect, the `useBlocker` flush, the `beforeunload` flush, and the failure path. |
| `app/lib/pending-document.ts`                                                 | Whole file, as the `"gen"` trigger — `flushPendingDocument()` awaited before AI generation and workspace operations.                               |
| `app/features/manuscript/document-content/document-content.tsx` lines 326-346 | `clearSaveError()` being called on every edit, which is what re-arms autosave after a failed save.                                                 |

**Sync commit: `711b3d2`.** The verification was last confirmed to describe the code above at
that commit. If any covered file has changed since, the verification needs another look before
its result can be trusted — see [When a change is intended](#when-a-change-is-intended).

Check with:

```bash
git diff --stat 711b3d2 -- app/features/manuscript/document-content/hooks/use-document-save.ts app/lib/pending-document.ts app/features/manuscript/document-content/document-content.tsx
```

## Scope: what this does not cover

Be precise about this when reporting a pass. The check covers the model, not the system.

- **Bounds.** At most 4 edits and 6 IPC writes per behavior. Longer sessions are not explored.
  The bounds are large enough to contain every shape of interleaving the pipeline has, but a
  pass is a statement about those bounds, not about all inputs.
- **One document at a time.** The model has a single chapter. Remounting onto a different
  chapter resets `saved.current` (`use-document-save.ts:90-103`); that reset is **not** modelled,
  so a lost-update across two documents sharing the single global `pendingDocument` slot would
  not be caught. This is the most valuable next target.
- **The renderer only.** `atomicWrite` (`electron/services/atomic-file.ts`), the SQLite
  transactions, and `serializeWorkspaceOperation` are modelled as a single `WriteOk` or
  `WriteFail`. Whether the main process writes the file atomically is assumed, not verified.
- **Event-loop assumption.** Promise callbacks are treated as atomic with their continuation, on
  the grounds that microtasks run to completion before any input event is delivered. If that
  assumption is wrong, the model is too optimistic.
- **Safety only.** The invariants say nothing bad happens. They do not say a save eventually
  happens — no liveness or fairness properties are checked.
- **Text is a version counter.** The model tracks whether the newest version reached disk, not
  what it says. Content corruption, encoding, and Tiptap normalization are out of scope.

## Files

| File                                             | What it is                                                                     |
| ------------------------------------------------ | ------------------------------------------------------------------------------ |
| `SaveSafety.tla`                                 | The model. Every variable and action cites the code it describes.              |
| `SaveSafety.cfg`                                 | The real code: bounds and invariants, `Mutation = "none"`.                     |
| `mutations/NoDrain.cfg`, `mutations/NoRearm.cfg` | The broken variants.                                                           |
| `check.mjs`                                      | The runner: resolves a JRE, fetches the jar, runs TLC, prints a plain verdict. |
| `tools/tla2tools.jar`                            | TLA+ 1.7.4. Downloaded on demand, gitignored.                                  |
