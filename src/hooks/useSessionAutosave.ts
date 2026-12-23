'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { drawnInk, useCanvasDispatch, useCanvasState } from '@/context/CanvasContext';
import { useSessionDispatch, useSessionState } from '@/context/SessionContext';
import { hasRecoveryCopy, loadRecoveredSession, saveRecoverableSession, settleInterruptedReplies, stageSession } from '@/lib/sessionRecovery';
import { boardToOpen, setBoardToOpen } from '@/lib/currentBoard';
import { checkInTitle } from '@/lib/checkIn';
import { allSolved, problemsTitle } from '@/lib/boardProblems';
import type { DrawingCanvasHandle } from '@/components/workspace/DrawingCanvas';
import { hasWork } from '@/lib/inkBoard/model';
import type { AutosaveStatus, BoardInk, Session, SessionType, TutorProblem } from '@/types';

const SAVE_DELAY_MS = 800;

// Everything a save writes except timestamps and the thumbnail, so an unchanged session isn't
// rewritten. The text is compared written out; the drawing is compared as the object it is (the
// board makes a new one for every change) and pictures as the strings they are. Writing a board
// with pictures out as text on every save made several copies of megabytes at once.
type ContentKey = readonly unknown[];
const contentKey = (session: Session): ContentKey => [
  JSON.stringify([
    session.problemStatement, session.chatHistory, session.isSolved, session.sessionType, session.checkIn ?? null,
    session.writeUp?.tex ?? null, session.paper ?? null, session.currentProblem ?? null, session.tutorProblem ?? null,
    session.problems?.map(({ problemImage, ...problem }) => { void problemImage; return problem; }) ?? null,
  ]),
  session.problemImage, session.ink ?? null, ...(session.problems ?? []).map((problem) => problem.problemImage),
];
const sameContent = (a: ContentKey | null, b: ContentKey | null) =>
  Boolean(a && b) && a!.length === b!.length && a!.every((part, index) => Object.is(part, b![index]));

const rememberCurrent = setBoardToOpen;
const emptyInk: Pick<BoardInk, 'images'> = { images: [] };

/**
 * Saves the open session to IndexedDB shortly after each change, flushes it when the page is
 * hidden, and (on /board) reopens it after a reload. Returns the save status and the ways
 * to switch sessions. The Shelf passes `reopenLast: false`: it opens boards from its own URL.
 */
export function useSessionAutosave(canvasHandle: RefObject<DrawingCanvasHandle | null>, { reopenLast = true }: { reopenLast?: boolean } = {}) {
  const state = useSessionState();
  const sessionDispatch = useSessionDispatch();
  const { ink: canvasInk, pendingLoad, hasContent } = useCanvasState();
  const canvasDispatch = useCanvasDispatch();
  const [status, setStatus] = useState<AutosaveStatus>('idle');

  const latest = useRef({ ...state, canvasInk, pendingLoad, hasContent });
  useLayoutEffect(() => { latest.current = { ...state, canvasInk, pendingLoad, hasContent }; });

  // Id for a new session until its first save; created lazily so render stays pure.
  const draftId = useRef<string | null>(null);
  // The folder a new session started from a folder's page is filed in, on its first save.
  const draftFolder = useRef<string | undefined>(undefined);
  const createdAt = useRef(0);
  const thumbnail = useRef<Blob | null>(null);
  const savedKey = useRef<ContentKey | null>(null);
  // The drawing as last saved durably: a recovery copy leaves out the pictures that save holds.
  const savedInk = useRef<BoardInk | null>(null);
  // Whether the session opened was saved as ink (not an older drawing, converted as it opens).
  const openedInk = useRef(false);
  // The drawing a save under way is writing. Until it lands the store may hold either, so a
  // recovery copy leaves out only the pictures both have (a picture deleted, then put back by undo
  // while that save runs, is in neither once it lands).
  const savingInk = useRef<Pick<BoardInk, 'images'> | null>(null);
  const heldPictures = useCallback((): Pick<BoardInk, 'images'> | null => {
    const saved = savedInk.current;
    const saving = savingInk.current;
    if (!saved || !saving) return saved;
    const landing = new Map(saving.images.map((image) => [image.id, image.src]));
    return { images: saved.images.filter((image) => landing.get(image.id) === image.src) };
  }, []);
  // True from a load request until the editor shows it; nothing is saved in between.
  const loading = useRef(true);
  const awaitingEditor = useRef(false);
  // A session restored from its recovery copy still needs its durable save.
  const loadedUnsaved = useRef(false);
  // Set once the student opens or starts a session, so a slow reload restore can't replace it.
  const switched = useRef(false);
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));

  const snapshot = useCallback((): Session | null => {
    if (loading.current) return null;
    const s = latest.current;
    // Read the board directly: the context mirror lags a just-finished stroke. A board saved before
    // the ink board is converted as it opens (nothing is saved meanwhile, see `loading`), so it is
    // saved as ink, and the old drawing goes, once it changes.
    const handle = canvasHandle.current;
    const ink = drawnInk(handle ? handle.getInk() : s.canvasInk);
    const hasDrawing = s.hasContent || Boolean(ink && hasWork(ink));
    // A paper chosen on a new board counts as a change, so the choice isn't lost.
    if (!s.currentSessionId && !s.problemStatement.trim() && !s.problemImage && s.chatHistory.length === 0 && !hasDrawing && !s.paper) return null;
    if (!s.currentSessionId && !draftId.current) draftId.current = uuidv4();
    if (!createdAt.current) createdAt.current = Date.now();
    return {
      id: s.currentSessionId ?? draftId.current!,
      title: s.checkIn ? checkInTitle(s.checkIn) : s.tutorProblem?.title ? s.tutorProblem.title : s.problems ? problemsTitle(s.problems) : s.problemStatement.slice(0, 50) || 'Untitled',
      problemStatement: s.problemStatement,
      problemImage: s.problemImage,
      canvasStrokes: [],
      canvasDocument: null,
      ...(ink ? { ink } : {}),
      canvasImageBlob: thumbnail.current,
      chatHistory: s.chatHistory,
      createdAt: createdAt.current,
      updatedAt: Date.now(),
      // A board of several exercises is solved once all of them are.
      isSolved: s.problems ? allSolved(s.problems) : s.isSolved,
      sessionType: s.sessionType,
      ...(s.checkIn ? { checkIn: s.checkIn } : {}),
      ...(s.writeUp ? { writeUp: s.writeUp } : {}),
      ...(s.tutorProblem ? { tutorProblem: s.tutorProblem } : {}),
      ...(s.paper ? { paper: s.paper } : {}),
      ...(s.problems ? { problems: s.problems, ...(s.currentProblem ? { currentProblem: s.currentProblem } : {}) } : {}),
      ...(!s.currentSessionId && draftFolder.current ? { folderId: draftFolder.current } : {}),
    };
  }, [canvasHandle]);

  const persist = useCallback((): Promise<boolean> => {
    const run = async () => {
      const session = snapshot();
      if (!session) return true;
      const key = contentKey(session);
      if (sameContent(key, savedKey.current)) return true;
      setStatus('saving');
      try {
        // After the page unmounts there is no editor; keep the last thumbnail.
        const handle = canvasHandle.current;
        if (handle) thumbnail.current = await handle.captureThumbnail();
        savingInk.current = session.ink ?? emptyInk;
        try {
          await saveRecoverableSession({ ...session, canvasImageBlob: thumbnail.current }, savedInk.current);
        } finally { savingInk.current = null; }
        savedInk.current = session.ink ?? null;
        // The student may have moved to another session while this one was saving.
        const { currentSessionId } = latest.current;
        if (currentSessionId ? currentSessionId === session.id : draftId.current === session.id) {
          savedKey.current = key;
          if (!currentSessionId) {
            sessionDispatch({ type: 'SET_CURRENT_SESSION_ID', id: session.id });
            draftId.current = null;
          }
          if (reopenLast) rememberCurrent(session.id);
        }
        setStatus('saved');
        return true;
      } catch {
        setStatus('error');
        return false;
      }
    };
    // One save at a time, so an older snapshot never lands after a newer one.
    queue.current = queue.current.then(run, run);
    return queue.current;
  }, [snapshot, canvasHandle, sessionDispatch, reopenLast]);

  const applyLoad = useCallback((session: Session | undefined, type: SessionType = 'problem', tutorProblem?: TutorProblem) => {
    loading.current = true;
    awaitingEditor.current = true;
    savedKey.current = null;
    savedInk.current = null;
    openedInk.current = Boolean(session?.ink);
    try { loadedUnsaved.current = Boolean(session && hasRecoveryCopy(session.id)); } catch { loadedUnsaved.current = false; }
    draftId.current = null;
    draftFolder.current = undefined;
    createdAt.current = session?.createdAt ?? 0;
    thumbnail.current = session?.canvasImageBlob ?? null;
    if (session) {
      sessionDispatch({
        type: 'LOAD_SESSION',
        sessionId: session.id,
        problemStatement: session.problemStatement,
        problemImage: session.problemImage ?? null,
        chatHistory: settleInterruptedReplies(session.chatHistory),
        isSolved: session.isSolved,
        sessionType: session.sessionType,
        checkIn: session.checkIn,
        writeUp: session.writeUp,
        tutorProblem: session.tutorProblem,
        paper: session.paper,
        problems: session.problems,
        currentProblem: session.currentProblem,
        customTitle: session.customTitle,
      });
      canvasDispatch({ type: 'LOAD', document: session.canvasDocument, strokes: session.canvasStrokes, ink: session.ink });
    } else {
      sessionDispatch({ type: 'NEW_SESSION', sessionType: type, tutorProblem });
      canvasDispatch({ type: 'LOAD' });
    }
    if (reopenLast) rememberCurrent(session?.id ?? null);
    setStatus(session ? 'saved' : 'idle');
  }, [sessionDispatch, canvasDispatch, reopenLast]);

  /** Saves the current session, then opens a saved one. False when the current one couldn't be saved. */
  const openSession = useCallback(async (id: string): Promise<boolean> => {
    switched.current = true;
    if (!await persist()) return false;
    const session = await loadRecoveredSession(id).catch(() => undefined);
    if (!session) return false;
    applyLoad(session);
    return true;
  }, [persist, applyLoad]);

  /**
   * Saves the current session (unless it was just deleted), then starts an empty one (filed in
   * `folderId`, if given; a problem board the tutor writes the problem for, given `tutorProblem`).
   */
  const startNew = useCallback(async (type: SessionType, opts?: { discardCurrent?: boolean; folderId?: string; tutorProblem?: TutorProblem }): Promise<boolean> => {
    switched.current = true;
    if (!opts?.discardCurrent && !await persist()) return false;
    applyLoad(undefined, type, opts?.tutorProblem);
    draftFolder.current = opts?.folderId;
    return true;
  }, [persist, applyLoad]);

  // Reopen the last session after a reload.
  useEffect(() => {
    let active = true;
    const id = reopenLast ? boardToOpen() : null;
    if (!id) { loading.current = false; return; }
    loadRecoveredSession(id)
      .then((session) => { if (active && !switched.current) applyLoad(session); })
      .catch(() => { if (active && !switched.current) loading.current = false; });
    return () => { active = false; };
  }, [applyLoad, reopenLast]);

  // Once the editor shows a loaded session, take it as saved so opening one doesn't rewrite it.
  useEffect(() => {
    if (!awaitingEditor.current || pendingLoad) return;
    awaitingEditor.current = false;
    loading.current = false;
    const session = snapshot();
    savedKey.current = session && !loadedUnsaved.current ? contentKey(session) : null;
    // What was opened from the durable save holds its pictures there.
    // (A board from before the ink board is converted as it opens: that save has none of this ink.)
    savedInk.current = session && !loadedUnsaved.current && openedInk.current ? session.ink ?? null : null;
  }, [pendingLoad, snapshot]);

  // Save shortly after the student stops changing anything.
  useEffect(() => {
    const timer = setTimeout(() => { void persist(); }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [state.problemStatement, state.problemImage, state.chatHistory, state.isSolved, state.sessionType, state.paper, state.problems, state.currentProblem, state.tutorProblem, canvasInk, persist]);

  // A reload or closed tab can't wait for IndexedDB; keep a synchronous copy for the next load.
  const flush = useCallback(() => {
    const session = snapshot();
    if (!session || sameContent(contentKey(session), savedKey.current)) return;
    try { stageSession(session, heldPictures()); if (reopenLast) rememberCurrent(session.id); } catch { /* The save below may still finish. */ }
    void persist();
  }, [snapshot, persist, reopenLast, heldPictures]);

  useEffect(() => {
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [flush]);

  // Leaving through a link (e.g. to the Shelf) unmounts the page without a pagehide. A layout
  // cleanup runs while the editor handle is still attached, so the last stroke is included.
  useLayoutEffect(() => () => flush(), [flush]);

  return { status, saveNow: persist, openSession, startNew };
}
