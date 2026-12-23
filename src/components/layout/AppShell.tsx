'use client';

import { useRef, useState, useCallback, useEffect } from 'react';
import { CanvasProvider, useCanvasState } from '@/context/CanvasContext';
import { SessionProvider, useSessionState, useSessionDispatch } from '@/context/SessionContext';
import { paperFor } from '@/lib/paper';
import { useTutorChat } from '@/hooks/useTutorChat';
import { getTutorWaitMs } from '@/hooks/useRateLimit';
import { useSessionAutosave } from '@/hooks/useSessionAutosave';
import { useBoardFullScreen } from '@/hooks/useBoardFullScreen';
import { useToolsHidden } from '@/hooks/useToolsHidden';
import { useWriteUp } from '@/hooks/useWriteUp';
import { useTutorProblem } from '@/hooks/useTutorProblem';

import type { BoardMark, SessionType, TutorProblem } from '@/types';
import TopBar from './TopBar';
import BottomToolbar from './BottomToolbar';
import FavoriteButton from './FavoriteButton';
import { useFavorite, useMarkFavorites } from '@/hooks/useFavorite';
import { markAbout, useMarkConversation } from '@/hooks/useMarkConversation';
import { useQuietCheck } from '@/hooks/useQuietCheck';
import { BOARD_CHECK } from '@/lib/quietCheck';
import ProblemStatement from '../workspace/ProblemStatement';
import NoteHeader from '../workspace/NoteHeader';
import CheckInHeader from '../workspace/CheckInHeader';
import TutorProblemHeader from '../workspace/TutorProblemHeader';
import { checkInStarted, checkInTitle } from '@/lib/checkIn';
import DrawingCanvas, { type DrawingCanvasHandle } from '../workspace/DrawingCanvas';
import ChatPanel from '../chat/ChatPanel';
import BoardFrame from './BoardFrame';
import WriteUpPanel from '../workspace/WriteUpPanel';
import { KindIcon } from '@/components/common/Icons';
import { saveBoardAs } from '@/lib/exportBoard';
import { addPictureFromFile, pasteCopiedPicture } from '@/lib/boardPicture';

function AppContent() {
  const canvasHandle = useRef<DrawingCanvasHandle>(null);
  const [captureError, setCaptureError] = useState('');
  const [tutorOpen, setTutorOpen] = useState(false);
  const [writeUpOpen, setWriteUpOpen] = useState(false);
  const { fullScreen, toggle: toggleFullScreen } = useBoardFullScreen();
  const { toolsHidden, toggleTools } = useToolsHidden();

  const { isStreaming, isSolved, sessionType, problemStatement, problemImage, checkIn, chatHistory, paper: chosenPaper, currentSessionId, customTitle, conversationKey } = useSessionState();
  const paper = paperFor(chosenPaper, sessionType);
  const sessionDispatch = useSessionDispatch();
  const { sendHelp } = useTutorChat();
  const markConversation = useMarkConversation(canvasHandle, conversationKey);
  const quietCheck = useQuietCheck(canvasHandle);
  const { status: saveStatus, saveNow, startNew } = useSessionAutosave(canvasHandle);
  const writeUp = useWriteUp();
  const made = useTutorProblem();
  const { hasContent, pendingLoad } = useCanvasState();
  const { tutorProblem } = made;
  // A problem the tutor wrote is LaTeX; its board goes by the tutor's plain title.
  // A name given on Home comes first, as it does there.
  const problemTitle = customTitle || tutorProblem?.title || problemStatement.split('\n')[0].trim();
  const boardTitle = customTitle || (checkIn ? checkInTitle(checkIn) : (tutorProblem?.title || problemStatement) || (sessionType === 'note' ? 'Notes' : 'Problem'));
  // A board is starred once it is saved (has an id); the tutor reads its statement, or that it was a picture.
  const favorite = useFavorite(currentSessionId, {
    title: customTitle || (checkIn ? checkInTitle(checkIn) : problemTitle || 'Untitled problem'),
    problem: problemStatement.trim() ? problemStatement : problemImage ? 'A problem given as a picture' : 'Written on the board',
  });

  const markFavorites = useMarkFavorites(sessionType === 'note' ? currentSessionId : null, problemTitle || 'Notes');

  // Home opens a marked problem as /board?mark=<id>: once its notebook has loaded, show it.
  const markToShow = useRef<string | null>(null);
  useEffect(() => {
    const mark = new URLSearchParams(window.location.search).get('mark');
    if (!mark) return;
    markToShow.current = mark;
    window.history.replaceState(null, '', '/board');
  }, []);
  useEffect(() => {
    if (pendingLoad || !markToShow.current || !canvasHandle.current) return;
    if (canvasHandle.current.showMark(markToShow.current)) markToShow.current = null;
  }, [pendingLoad, currentSessionId]);

  // A new board opens with its tutor closed, so the problem or topic is in view.
  const { cancel: cancelWriteUp } = writeUp;
  const handleNew = useCallback((type: SessionType = 'problem', request?: TutorProblem) => {
    setCaptureError('');
    setTutorOpen(false);
    setWriteUpOpen(false);
    cancelWriteUp();
    void startNew(type, request ? { tutorProblem: request } : undefined);
  }, [startNew, cancelWriteUp]);

  // New from another page arrives as /board?new=problem|note, or new=tutor with what the problem
  // should be (topic, like, ask), and &folder=<id> from a folder's page; start it once, then drop it from the URL.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const type = params.get('new');
    if (type !== 'problem' && type !== 'note' && type !== 'tutor') return;
    window.history.replaceState(null, '', '/board');
    const request: TutorProblem | undefined = type === 'tutor' ? {
      topic: params.get('topic') ?? '',
      ...(params.get('like') ? { like: params.get('like')! } : {}),
      ...(params.get('ask') ? { ask: params.get('ask')! } : {}),
    } : undefined;
    void startNew(type === 'note' ? 'note' : 'problem', { folderId: params.get('folder') ?? undefined, tutorProblem: request });
  }, [startNew]);

  const handleAskForHelp = useCallback(async (picked?: string) => {
    if (getTutorWaitMs() > 0) return;
    // Read the editor directly: the context mirror lags a just-finished stroke.
    // The reply shows in the chat beside the board.
    setTutorOpen(true);
    // A check-in starts with the tutor's first problem; after that, Ask tutor hands in an answer.
    const question = checkIn ? (checkInStarted(chatHistory) ? 'Here is my answer.' : 'Start the check-in.') : picked;
    setCaptureError('');
    markConversation.end();
    try {
      if (!canvasHandle.current) throw new Error('The board is still loading. Please try again.');
      await sendHelp(await canvasHandle.current.captureForTutor(), question);
    } catch (error) {
      setCaptureError(error instanceof Error ? error.message : 'The board image could not be captured. Please try again.');
    }
  }, [sendHelp, checkIn, chatHistory, markConversation]);

  // Hint or Check on a problem marked in notes: its work alone, asked as a problem.
  const handleAskMark = useCallback(async (question: string, mark: BoardMark, items: string[]) => {
    if (getTutorWaitMs() > 0) return;
    setTutorOpen(true);
    setCaptureError('');
    try {
      if (!canvasHandle.current) throw new Error('The board is still loading. Please try again.');
      // Follow-ups stay on this problem until something else is asked.
      markConversation.start(mark);
      await sendHelp(await canvasHandle.current.captureForTutor(items), question, markAbout(mark));
    } catch (error) {
      setCaptureError(error instanceof Error ? error.message : 'The board image could not be captured. Please try again.');
    }
  }, [sendHelp, markConversation]);

  const getBoardImages = markConversation.followUpImages;

  const handleSetProblemImage = useCallback(async () => {
    const image = await canvasHandle.current?.captureImage();
    if (image) sessionDispatch({ type: 'SET_PROBLEM_IMAGE', image });
  }, [sessionDispatch]);

  // Stable refs so the keyboard listener never needs to be re-registered
  const saveNowRef = useRef(saveNow);
  useEffect(() => { saveNowRef.current = saveNow; }, [saveNow]);

  // Keyboard shortcuts — registered once; refs always have the latest values
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Don't fire shortcuts when typing in inputs or contenteditable elements
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return;

      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      // Undo, redo and delete are the ink board's own shortcuts.
      if (mod && key === 's') {
        e.preventDefault();
        void saveNowRef.current();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  return (
    <div className="h-screen flex flex-col bg-gray-50">
      {!fullScreen && <TopBar
        onNew={handleNew}
        saveStatus={saveStatus}
        onSave={saveNow}
        isStreaming={isStreaming}
      />}

      {captureError && <p role="alert" className="px-4 py-2 text-sm text-red-700 bg-red-50">{captureError}</p>}

      <BoardFrame
        fullScreen={fullScreen}
        source={checkIn
          ? { label: 'Check-in', content: <CheckInHeader checkIn={checkIn} started={checkInStarted(chatHistory)} onShowProblem={tutorOpen ? undefined : () => setTutorOpen(true)} /> }
          : sessionType === 'note'
          ? { label: 'Topic', content: <NoteHeader /> }
          : tutorProblem
          ? {
              label: 'Problem',
              content: (
                <TutorProblemHeader
                  tutorProblem={tutorProblem}
                  problem={problemStatement}
                  draft={made.draft}
                  error={made.error}
                  onRetry={() => void made.retry()}
                  // Only while nothing on the board or in the chat is about the problem shown.
                  onAnother={hasContent || chatHistory.length > 0 || isStreaming ? undefined : made.another}
                />
              ),
            }
          : {
              label: 'Problem',
              compact: true,
              content: (
                <ProblemStatement
                  onCaptureProblemImage={handleSetProblemImage}
                  onPutOnBoard={(image) => void canvasHandle.current?.placeProblemImage(image)}
                />
              ),
            }}
        title={(
          <>
            <p className="flex items-center gap-1 text-xs text-gray-600"><KindIcon type={sessionType} />{checkIn ? 'Check-in' : sessionType === 'note' ? 'Notes' : 'Problem'}</p>
            <h1 className="font-semibold text-gray-900 truncate">{customTitle || (checkIn ? checkInTitle(checkIn) : problemTitle) || (sessionType === 'note' ? 'New notes' : 'New problem')}</h1>
          </>
        )}
        canvas={<DrawingCanvas handleRef={canvasHandle} toolsHidden={toolsHidden} onShowTools={toggleTools} paper={paper}
          ask={checkIn ? undefined : { sessionType, onAsk: (question) => void handleAskForHelp(question), onAskMark: (question, mark, items) => void handleAskMark(question, mark, items), onMarkSolved: (mark, items) => void quietCheck({ sessionId: currentSessionId, key: mark.id, items, ...markAbout(mark) }), disabled: isStreaming }}
          paged={sessionType === 'note'} markFavorites={markFavorites} />}
        toolbar={(
          <BottomToolbar
            onAskForHelp={(question) => void handleAskForHelp(question)}
            checkInLabel={checkIn ? (checkInStarted(chatHistory) ? 'Hand in answer' : 'Start check-in') : undefined}
            onClear={() => canvasHandle.current?.clear()}
            isStreaming={isStreaming}
            isSolved={isSolved}
            onToggleSolved={() => {
              sessionDispatch({ type: 'TOGGLE_SOLVED' });
              // Marked solved: the tutor reads it quietly, for Home only.
              if (!isSolved) void quietCheck({ sessionId: currentSessionId, key: BOARD_CHECK, problemStatement, problemImage });
            }}
            sessionType={sessionType}
            paper={{ value: paper, onChange: (next) => sessionDispatch({ type: 'SET_PAPER', paper: next }) }}
            fullScreen={{ on: fullScreen, toggle: toggleFullScreen }}
            tools={{ hidden: toolsHidden, toggle: toggleTools }}
            tutor={{ open: tutorOpen, toggle: () => setTutorOpen((open) => !open) }}
            onSaveAs={(format) => void saveBoardAs(canvasHandle.current, format, boardTitle)}
            onAddPicture={(file) => void addPictureFromFile(canvasHandle.current, file)}
            onPastePicture={() => void pasteCopiedPicture(canvasHandle.current)}
            onWriteUp={() => setWriteUpOpen(true)}
            favorite={checkIn ? undefined : (
              <FavoriteButton favorite={favorite.favorite} disabled={!currentSessionId} failed={favorite.failed}
                onStar={(reason) => void favorite.star(reason)} onUnstar={() => void favorite.unstar()} />
            )}
          />
        )}
        tutor={{ open: tutorOpen, onClose: () => setTutorOpen(false), content: <ChatPanel visible={tutorOpen} getBoardImages={getBoardImages} onAskForHelp={handleAskForHelp} /> }}
      />

      {writeUpOpen && (
        <WriteUpPanel
          // Closing stops a write-up in progress, so it can't hold up the tutor unseen.
          onClose={() => { writeUp.cancel(); setWriteUpOpen(false); }}
          title={boardTitle}
          writeUp={writeUp.writeUp}
          draft={writeUp.draft}
          error={writeUp.error}
          tutorBusy={writeUp.tutorBusy}
          onEdit={writeUp.edit}
          onConvert={() => void writeUp.convert(async () => await canvasHandle.current?.captureImage() ?? '')}
        />
      )}
    </div>
  );
}

export default function AppShell() {
  return (
    <CanvasProvider>
      <SessionProvider>
        <AppContent />
      </SessionProvider>
    </CanvasProvider>
  );
}
