---
name: verify-groomi
description: Drive the real Groomi desktop app (Electron + React Router renderer) from a scenario script to prove a change works the way a user would see it. Boots the built app against a disposable workspace, clicks the real UI, and captures screenshots plus on-disk readback as evidence. Use when a change touches the manuscript editor, AI comment or story-memory generation, manuscript review, settings, trash, or backup — anything where "the tests pass" is not the same as "the app works".
---

# Verify Groomi

Groomi is a local Electron desktop app for web-novel authors: a workspace of chapters, a
Tiptap draft/manuscript editor, and AI features (virtual reader comments, per-chapter story
memory, manuscript review) that run through Ollama or OpenRouter. The only surface a user
touches is the desktop window. There is no CLI and no server.

This skill drives that window. You write a **scenario** — a small CommonJS module — and the
harness boots the real app around it: real main process, real IPC handlers, real services,
real SQLite, real renderer bundle. Only the outbound AI call is yours to decide.

Read [`features/README.md`](./features/README.md) before driving. It is the maintained map of
what Groomi does and how to reach each behavior as a user. A proof that drives one convenient
entry point is incomplete when the feature file lists others.

## Launch

Everything runs from the repository root, `C:\project\groomi`.

```bash
# once, and again after any change to app/ or electron/
pnpm build

# every drive: one scenario, one throwaway Electron instance, one disposable workspace
node .claude/skills/verify-groomi/harness/drive.mjs .claude/skills/verify-groomi/scenarios/<name>.cjs
```

`drive.mjs` creates a fresh temp directory, points Electron's `userData` and the Groomi
workspace at it, seeds two chapters, boots the app, and runs your scenario.

**Ready means hydrated, not merely open.** The harness blocks until the renderer is on
`/workroom`, has rendered an `h1`, shows the seeded chapter `첫 회차`, and no longer shows
`워크스페이스를 불러오는 중입니다.` It prints `READY: groomi workroom hydrated` when the app
is genuinely usable. A window that exists but is still loading the workspace will fail
selectors in confusing ways, which is why this gate is not just "did a window appear".

Seeded baseline, identical on every run:

- Workspace at `<temp>/workspace`, Electron `userData` at `<temp>/app-data`.
- Chapter `첫 회차` with draft `기존에 저장된 초안` and manuscript `기존에 저장된 원고`.
- Chapter `두 번째 회차`, empty.
- Selected LLM model `verify-local-model`; `ollama:is-running` stubbed to `true` so no local
  Ollama install is required.

Options: `--show` to watch the window, `--width`/`--height` to resize (use `--width 1920
--height 1080` for presentable screenshots), `--evidence <dir>` to redirect artifacts.

**Teardown is automatic.** See [Cleanup](#cleanup).

### Do not use `pnpm dev` to verify

`pnpm dev` runs against your real `userData` and your real manuscript workspace. Driving it
would mutate the user's own writing. Use it to look at the app by hand; never to drive it.

## Doctor

One read-only check, no side effects. Groomi has no long-lived server, so "the instance" is
the built checkout every scenario boots from.

```bash
node .claude/skills/verify-groomi/harness/doctor.mjs
```

It verifies the Electron binary resolves, the five compiled main-process artifacts scenarios
import exist, `build/client/index.html` exists, `public/licenses/` was generated, and — the
check that actually catches people — that `dist-electron/` is newer than `electron/` and
`build/client/` is newer than `app/`. A build older than its sources will happily run and
prove the wrong code. Exits `0` and prints `Healthy. Safe to drive.`; otherwise exits `1` and
names the command that fixes each failure.

Run it first whenever a scenario fails in a way that does not make sense.

## Drive

A scenario is `module.exports = async (ctx) => { ... }` in a `.cjs` file under
`scenarios/`. Throwing fails the run; returning normally passes it. The harness asserts at the
end that the renderer logged no errors and that you captured at least one artifact.

`ctx` gives you:

| Name                                                                                                  | What it does                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `click(label)`                                                                                        | Clicks the `button`/`a`/`div.truncate` whose trimmed text equals `label`, or a `role="option"` with that text. Throws with the visible page text when nothing matches. |
| `clickEnabled(label, timeout)`                                                                        | Waits for the button with that exact text to stop being `disabled`, then clicks it. Use this for every AI action and for 저장 — see the gotcha below.                  |
| `until(check, description, timeout = 15000)`                                                          | Polls `check` every 40 ms. Throws naming `description` on timeout. The workhorse — never `setTimeout` and hope.                                                        |
| `js(expression)`                                                                                      | `executeJavaScript` in the renderer. Returns the value.                                                                                                                |
| `edit(text, editorIndex = 0)`                                                                         | Selects all of the Nth `[contenteditable="true"]` and types `text` through real input events, then waits for it to land. Index `0` is 초안, `1` is 원고 in split view. |
| `type(selector, text)`                                                                                | Focuses a plain input and types into it.                                                                                                                               |
| `insertText(text)`                                                                                    | Types into whatever has focus.                                                                                                                                         |
| `shot(name)`                                                                                          | Waits for fonts, images and two frames, then writes `<evidence>/<name>.png`.                                                                                           |
| `record(name, value)`                                                                                 | Writes a string or JSON artifact to `<evidence>/<name>`.                                                                                                               |
| `stub(channel, handler)`                                                                              | Replaces an IPC channel for the rest of the run.                                                                                                                       |
| `service`                                                                                             | The real `workspaceService`, for reading state back out of the workspace.                                                                                              |
| `documents.first` / `documents.second`                                                                | `{ id, path }` for the two seeded chapters.                                                                                                                            |
| `window`, `app`, `assert`, `load`, `workspace`, `root`, `evidenceDir`, `rendererErrors`, `seededText` | Escape hatches, all from the live app.                                                                                                                                 |

Prefer stable handles in this order: `aria-label`, `role`, visible button text, then
`data-task-id`. Groomi labels its interactive elements generously — `[aria-label="원고 본문"]`,
`[aria-label="문장부호 · 특수기호"]`, `input[aria-label^="댓글 선택:"]`,
`[data-task-id]`. Reach for a CSS class only when nothing else exists; `.typo-b6-r` (the save
status line) and `.modal-overlay--open` (the open modal) are the two that have no better handle.

**Clicking a disabled button silently does nothing.** Every AI action button (`댓글 생성`,
`회차 정보 생성`, `원고 리뷰 생성`) starts disabled while `useAiStatus` runs its first check, and
`저장` is disabled while a background task or a review is running. A plain `click` on any of
them succeeds, does nothing, and your next `until` times out with a misleading message. Use
`clickEnabled` instead. This cost the first run of three of the four scenarios here.

The UI is Korean by default. Labels in your selectors are Korean strings. The language
selector (`select[aria-label="언어"]`) switches to English and re-labels everything, including
`aria-label`s — if you switch language mid-scenario, your selectors must switch with it.

### Deciding what to stub

Stub at a production boundary, not around the behavior you are verifying.

- **Nothing to stub** — editing, saving, navigation, trash, backup, licence notices, story
  memory _review and save_. Drive these with no stubs at all. Strongest proof.
- **Stub `globalThis.fetch`** for OpenRouter work. This is the real external boundary: the
  app's provider selection, prompt assembly, JSON-schema request, response parsing, cost
  accounting and persistence all still run. Assert on the outgoing request body — that it
  carries the manuscript and not the draft, that `response_format.type` is `json_schema`.
  `tests/electron-ui.cjs` (search `globalThis.fetch =`) is a working model.
- **Stub the IPC channel** (`comment:generateComments`, `story-memory:*`, `review:generate`)
  only when the AI result is a fixture for something else you are proving — a failure path, a
  retry, concurrency, a disabled button. Stubbing the channel skips the generation service, so
  it proves the UI, not the generation.

Never verify generation by calling `service.generateComments` directly and asserting the UI
later. Click 댓글 생성 like a user.

## Evidence

Artifacts go to `release/verify/<scenario-name>/`, outside the disposable workspace and inside
the gitignored `release/` directory. `drive.mjs` clears that directory at the start of each run
so a previous run's artifacts can never pose as this run's proof, and prints every file it
kept when the run ends. Each `shot`/`record` prints `EVIDENCE: <path>`.

Proof standards:

- **Drive the real user path.** Click the control a user clicks. Do not call a service setter
  and screenshot the result.
- **Capture the action and the resulting state**, not only the final screen. Shoot before the
  action and after it.
- **Verify the side effect alongside what is visible.** Groomi writes chapters to
  `<workspace>/<title>.json` and comments to SQLite. A toast saying 저장완료 is not proof that
  anything was written — read it back with `service.getDocument(path)`,
  `service.listGeneratedComments(path)`, `service.getTrashItems()` and `record` the result.
- **Re-enter through the UI** to prove persistence. Switch chapters and come back; the
  rehydrated screen is the proof, not the one you just typed into.
- **Mock only at a production boundary** — see [Deciding what to stub](#deciding-what-to-stub).
- **Report unreachable paths.** If the seeded baseline lacks a precondition a journey needs,
  fail the run and put the reason in that feature's `Gotchas`. Never weaken the journey so it
  passes.

On failure the harness writes `<evidence>/failure.png` from the live window before tearing
down, and dumps the renderer error log. That screenshot is usually enough to see what went
wrong — read it before guessing.

## Cleanup

`drive.mjs` handles it; you do not write teardown in a scenario.

On every exit, pass or fail, the harness destroys the window, emits `before-quit`, drains
in-flight workspace writes through `serializeWorkspaceOperation` so cleanup cannot race a save,
exits the Electron process, and only then removes the temp workspace (Chromium releases its
profile files only after the process exits, with retries for Windows file locks).

Cleanup removes the instance and the scratch workspace. It never touches
`release/verify/`. Evidence survives the teardown by design — confirm your artifacts are still
there after the run; `drive.mjs` prints them.

Each run owns a uniquely named temp directory, so **scenarios can run side by side** without
interfering. The harness only ever kills the process it spawned — never kill Electron by
process name, you will take down the user's own running Groomi.

Scratch scenarios under `scenarios/` are yours to delete when done. Keep one only if it earns a
place in the feature map.

## Helpers

All three ship with this skill and run from the repository root:

| File                 | Invocation                                                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `harness/drive.mjs`  | `node .claude/skills/verify-groomi/harness/drive.mjs <scenario.cjs> [--evidence <dir>] [--width <px>] [--height <px>] [--show]` |
| `harness/doctor.mjs` | `node .claude/skills/verify-groomi/harness/doctor.mjs`                                                                          |
| `harness/boot.cjs`   | Not run directly. `drive.mjs` spawns it as the Electron entry point; it builds `ctx` and calls your scenario.                   |

`scenarios/manuscript-save.cjs` is a worked example covering the full shape — open a chapter,
edit, save, read the side effect back off disk, reopen through the UI, capture four artifacts.
Copy it as the starting point for a new scenario.

## Relationship to the existing tests

`pnpm test:ui` runs `tests/electron-ui.cjs`, a single 1500-line regression pass over the whole
app. Keep using it as the pre-release gate, and add to it when you add permanent coverage.

This skill is the other half: boot the same app and drive **one** feature for **one** change,
in seconds, with evidence. Reach for `tests/electron-ui.cjs` when you need a selector or a
stubbing pattern — it is the proven reference and the harness here is extracted from it.
