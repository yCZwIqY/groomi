-------------------------------- MODULE SaveSafety --------------------------------
(***************************************************************************)
(* A model of Groomi's manuscript save pipeline: the promise that an       *)
(* author's typed text is never silently lost.                             *)
(*                                                                         *)
(* Code this model describes:                                              *)
(*   app/features/manuscript/document-content/hooks/use-document-save.ts   *)
(*   app/lib/pending-document.ts                                           *)
(*   app/features/manuscript/document-content/document-content.tsx:326-346 *)
(*                                                                         *)
(* Text is modelled as a version counter rather than a string: what        *)
(* matters is whether the newest version the author produced has reached   *)
(* disk, not what it says.                                                 *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS
  MaxEdits,   \* bound on how many times the author types
  MaxWrites,  \* bound on how many updateDocument() calls may be issued
  Mutation    \* "none" | "noDrain" | "noRearm"  -- see mutations/ for the broken variants

\* Everything that awaits the save promise and then acts as though the text is safe.
\*   "nav"   use-document-save.ts:127-145  useBlocker -> blocker.proceed()
\*   "close" use-document-save.ts:147-162  beforeunload -> window.close()
\*   "gen"   pending-document.ts:14        flushPendingDocument(), awaited before
\*                                         AI generation and workspace operations
Blocking == {"nav", "close", "gen"}

VARIABLES
  typed,       \* document-content.tsx setDraft/setManuscript -- newest text the author made
  savedMirror, \* use-document-save.ts:23  saved.current
  disk,        \* what updateDocument() has actually persisted
  pc,          \* position inside save()'s operation: "idle" | "check" | "writing"
  snap,        \* use-document-save.ts:50  const snapshot = current.current
  wrote,       \* has this operation written at least once (distinguishes while from if)
  timer,       \* use-document-save.ts:121 the 1000 ms debounce timeout, armed or not
  err,         \* use-document-save.ts:20  saveError
  waiters,     \* which Blocking triggers are awaiting the in-flight promise
  writes,      \* number of updateDocument() calls issued, bounds the state space
  silentLoss   \* a waiter was allowed to proceed while disk was behind typed

vars ==
  <<typed, savedMirror, disk, pc, snap, wrote, timer, err, waiters, writes, silentLoss>>

TypeOK ==
  /\ typed       \in 0..MaxEdits
  /\ savedMirror \in 0..MaxEdits
  /\ disk        \in 0..MaxEdits
  /\ snap        \in 0..MaxEdits
  /\ pc          \in {"idle", "check", "writing"}
  /\ wrote       \in BOOLEAN
  /\ timer       \in BOOLEAN
  /\ err         \in BOOLEAN
  /\ waiters     \subseteq Blocking
  /\ writes      \in 0..MaxWrites
  /\ silentLoss  \in BOOLEAN

Init ==
  /\ typed       = 0
  /\ savedMirror = 0
  /\ disk        = 0
  /\ snap        = 0
  /\ pc          = "idle"
  /\ wrote       = FALSE
  /\ timer       = FALSE
  /\ err         = FALSE
  /\ waiters     = {}
  /\ writes      = 0
  /\ silentLoss  = FALSE

\* use-document-save.ts:117-118  dirty
Dirty == savedMirror # typed

\* use-document-save.ts:32-36  hasChanges()
HasChanges == (pc # "idle") \/ Dirty

\* No save running, no debounce armed, nobody waiting on a flush.
Quiescent == (pc = "idle") /\ (timer = FALSE) /\ (waiters = {})

(***************************************************************************)
(* The author types.                                                       *)
(*                                                                         *)
(* document-content.tsx:332 calls clearSaveError() before setDraft(), so a *)
(* keystroke clears the failure flag. use-document-save.ts:119-125 then    *)
(* arms the 1000 ms debounce, unless a save is already running.            *)
(*                                                                         *)
(* Mutation "noRearm" models losing props.draft from that effect's         *)
(* dependency array, so new input never arms the timer.                    *)
(***************************************************************************)
Type ==
  /\ typed < MaxEdits
  /\ typed' = typed + 1
  /\ err' = FALSE
  /\ timer' = ((Mutation # "noRearm") /\ (pc = "idle"))
  /\ UNCHANGED <<savedMirror, disk, pc, snap, wrote, waiters, writes, silentLoss>>

\* use-document-save.ts:38-42  save() entry, when nothing is in flight.
StartOperation ==
  /\ pc' = "check"
  /\ wrote' = FALSE
  /\ err' = FALSE
  /\ timer' = FALSE

\* use-document-save.ts:121-123  the debounce fires.
TimerFire ==
  /\ timer
  /\ pc = "idle"
  /\ IF HasChanges
       THEN StartOperation
       ELSE /\ timer' = FALSE
            /\ UNCHANGED <<pc, wrote, err>>
  /\ UNCHANGED <<typed, savedMirror, disk, snap, waiters, writes, silentLoss>>

\* The author presses 저장.
ManualSave ==
  /\ pc = "idle"
  /\ HasChanges
  /\ StartOperation
  /\ UNCHANGED <<typed, savedMirror, disk, snap, waiters, writes, silentLoss>>

(***************************************************************************)
(* A navigation, a window close, or a flushPendingDocument() before AI     *)
(* generation. Each awaits save() and then proceeds as though the author's *)
(* text is safe on disk.                                                   *)
(*                                                                         *)
(* use-document-save.ts:39  if (inFlight.current) return inFlight.current;  *)
(* so a request arriving mid-save simply joins the running operation.      *)
(***************************************************************************)
Request(w) ==
  /\ w \notin waiters
  /\ IF pc # "idle"
       THEN /\ waiters' = waiters \cup {w}
            /\ UNCHANGED <<pc, wrote, err, timer, silentLoss>>
       ELSE IF HasChanges
         THEN /\ waiters' = waiters \cup {w}
              /\ StartOperation
              /\ UNCHANGED silentLoss
         ELSE \* save():40 returns at once; the caller proceeds immediately
              /\ silentLoss' = (silentLoss \/ (disk # typed))
              /\ UNCHANGED <<waiters, pc, wrote, err, timer>>
  /\ UNCHANGED <<typed, savedMirror, disk, snap, writes>>

(***************************************************************************)
(* use-document-save.ts:46-49  the drain loop condition.                   *)
(*                                                                         *)
(* Continuing re-reads current.current, so text typed during the await is  *)
(* picked up before the operation resolves. Exiting resolves the promise:  *)
(* line 81 clears inFlight, line 82 clears saving, which re-runs the       *)
(* debounce effect, and every waiter proceeds.                             *)
(*                                                                         *)
(* Mutation "noDrain" models rewriting that while into an if, so the loop  *)
(* body runs at most once per operation.                                   *)
(***************************************************************************)
LoopCheck ==
  /\ pc = "check"
  /\ LET continue == Dirty /\ ((Mutation # "noDrain") \/ ~wrote)
     IN IF continue
          THEN /\ snap' = typed
               /\ pc' = "writing"
               /\ UNCHANGED <<timer, waiters, silentLoss>>
          ELSE /\ pc' = "idle"
               /\ snap' = snap
               \* setSaving(false) re-runs the debounce effect
               /\ timer' = ((Mutation # "noRearm") /\ Dirty /\ ~err)
               /\ silentLoss' = (silentLoss \/ (waiters # {} /\ disk # typed))
               /\ waiters' = {}
  /\ UNCHANGED <<typed, savedMirror, disk, wrote, err, writes>>

\* use-document-save.ts:52-70  await updateDocument(...) resolves, then
\* saved.current is set to the snapshot that was sent.
WriteOk ==
  /\ pc = "writing"
  /\ writes < MaxWrites
  /\ writes' = writes + 1
  /\ disk' = snap
  /\ savedMirror' = snap
  /\ wrote' = TRUE
  /\ pc' = "check"
  /\ UNCHANGED <<typed, snap, timer, err, waiters, silentLoss>>

(***************************************************************************)
(* The IPC rejects: the main process could not write the file.             *)
(* use-document-save.ts:77-83 sets saveError and clears inFlight.          *)
(* No waiter proceeds -- the blocker resets (line 137), the close handler  *)
(* only toasts (line 158), and generation aborts.                          *)
(***************************************************************************)
WriteFail ==
  /\ pc = "writing"
  /\ writes < MaxWrites
  /\ writes' = writes + 1
  /\ pc' = "idle"
  /\ err' = TRUE
  /\ timer' = FALSE   \* the debounce effect refuses to arm while saveError is set
  /\ waiters' = {}
  /\ UNCHANGED <<typed, savedMirror, disk, snap, wrote, silentLoss>>

Next ==
  \/ Type
  \/ TimerFire
  \/ ManualSave
  \/ LoopCheck
  \/ WriteOk
  \/ WriteFail
  \/ \E w \in Blocking : Request(w)

Spec == Init /\ [][Next]_vars

(***************************************************************************)
(* The properties.                                                         *)
(***************************************************************************)

\* Nothing that waited on a save is ever told the text is safe while disk
\* is still behind what the author typed. Breaking this loses an author's
\* words at a chapter switch, at window close, or feeds stale text to the AI.
NoSilentLoss == ~silentLoss

\* Whenever the app comes to rest, either everything the author typed is on
\* disk, or the failure indicator is showing. There is no third outcome in
\* which text is only in memory and the author believes it was saved.
QuiescentIsSaved == Quiescent => ((disk = typed) \/ err)

\* saved.current is an honest proxy for the file on disk. hasChanges() and
\* the dirty flag both compare against the mirror rather than against disk,
\* so the blocker is only sound if these never diverge.
MirrorTracksDisk == savedMirror = disk

=============================================================================
