# Groomi verification map

This directory is the maintained source for verifying Groomi's user-facing behavior. Read this
index before driving the app, then use the matching feature file as the recipe. Keep it honest:
when a change adds, moves, or renames a user path, update the feature file in the same commit.

## Baseline preconditions

- Build the checkout: `pnpm build`. Confirm with
  `node .claude/skills/verify-groomi/harness/doctor.mjs`, which must print `Healthy. Safe to drive.`
- Drive with `node .claude/skills/verify-groomi/harness/drive.mjs <scenario.cjs>`. Every run gets
  its own temp `userData` and workspace, so runs do not share state.
- The seeded workspace holds exactly two chapters: `첫 회차` (draft `기존에 저장된 초안`,
  manuscript `기존에 저장된 원고`) and `두 번째 회차` (empty). The app opens on `/workroom`.
- Selected LLM model is `verify-local-model` and `ollama:is-running` is stubbed `true`. No local
  Ollama or OpenRouter key exists until a scenario creates one.
- Never drive an instance this verification run did not start. `pnpm dev` points at the user's
  real manuscripts — do not drive it.

## Driving conventions

- Start every recipe from the baseline above unless its preconditions say otherwise.
- Prefer `aria-label`, then `role`, then exact visible button text. Use `data-task-id` for
  background task rows. Avoid CSS classes except `.modal-overlay--open` and `.typo-b6-r`, which
  have no better handle.
- The UI is Korean. Keep every quoted label exactly as written here, including spacing — the
  `click` helper matches on trimmed text equality, not substring.
- Wait with `until(...)`, never a bare sleep. Groomi saves on a debounce and generates in the
  background; a fixed delay will be flaky in both directions.
- Decide stubs by the rule in [`../SKILL.md`](../SKILL.md#deciding-what-to-stub): nothing for
  local behavior, `globalThis.fetch` for OpenRouter, the IPC channel only when the AI result is
  a fixture for something else.
- Cleanup is automatic and never removes proof artifacts.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- UI proof is a screenshot from `shot(...)` with the relevant control and its result visible.
- Mutation proof additionally reads the stored value back: `service.getDocument(path)` for
  chapter text and story memory, `service.listGeneratedComments(path)` for comments,
  `service.getTrashItems()` for trash, `service.getSettingInfo()` for AI settings, recorded with
  `record(...)`.
- Persistence proof re-enters through the UI — switch chapters or routes and come back.
- Record which feature ID and which entry point an artifact covers.
- Report an unreachable path with the attempted step and the unmet precondition. Do not report a
  skipped entry point as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible
behavior, then uses exactly four H2 sections in this order.

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with the verify-groomi harness` starts with `Preconditions:` and pairs each user
   action with the exact call and the observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

Keep implementation details out of the map. Name only user paths, stable handles, required
state, calls, and observable proof.

## Features

Every entry below has an executed scenario under `../scenarios/`. Run one with:

```bash
node .claude/skills/verify-groomi/harness/drive.mjs .claude/skills/verify-groomi/scenarios/<name>.cjs
```

| Feature                                                  | Scenario                   | Stubs used              | What it proves                                                                                                                          |
| -------------------------------------------------------- | -------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| [Manuscript editing and saving](./manuscript-editing.md) | `manuscript-save.cjs`      | none                    | Typing, 저장, the on-disk side effect, and rehydration after leaving the chapter.                                                       |
| [AI virtual reader comments](./ai-comments.md)           | `ai-comments.cjs`          | `globalThis.fetch` only | Persona payload, real prompt assembly and parsing, SQLite persistence, selection and both deletion flows.                               |
| [Story memory](./story-memory.md)                        | `story-memory.cjs`         | none                    | The tabbed modal, hand-editing a character, persistence, and that unsaved manuscript text survives.                                     |
| [Manuscript review](./manuscript-review.md)              | `manuscript-review.cjs`    | `review:generate`       | Five criteria plus overall, regeneration, reopen, the save/comment locking matrix, and that a review is **not** written to the chapter. |
| [AI provider settings](./ai-provider-settings.md)        | `ai-provider-settings.cjs` | `globalThis.fetch` only | Provider switch, encrypted key storage, connection check, recommendations, model search, usage, backup exclusion, key deletion.         |

Not covered by any scenario yet, though the files describe them: `memory-generate`,
`memory-group-view`, `comments-background` (the task panel, retry and cost display), and
`edit-tools` / `edit-save-failure` from manuscript editing.

## Not yet mapped

These are real user features with no file here yet. A proof that touches them is incomplete
until one is written — write it rather than driving them ad hoc.

- Workspace tree management: creating groups (장편/단편) and documents, renaming, moving.
- Trash: pagination, cross-page selection, batch purge, and group restore.
- Workspace backup and restore (`원고 백업·복원` in settings).
- Licence and attribution notices (`라이선스 및 출처 보기`), including offline search and paging.
- Background task panel: progress, failure reasons, retry, and per-task cost.
- Korean/English interface switching.
- Long-form group detail tabs (`/manuscript` group view).
