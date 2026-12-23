import { v4 as uuidv4 } from 'uuid';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { bookFolder, bookFolderId, changeSession, deleteSession, deleteShelfDocument, loadSession, saveFolder, saveSession, saveShelfDocument, shelfSessionId } from '@/lib/db';
import { cropParts, imageFileToPng, openPdf, pageImage, renderCover } from '@/lib/pdf';
import { discardRecoveryCopy, hasRecoveryCopy, loadRecoveredSession, saveRecoverableSession } from '@/lib/sessionRecovery';
import { boardMarkOf, markSolved, sameBoard, withoutProblem, withProblemNamed } from '@/lib/boardProblems';
import { pageName } from '@/lib/reader';
import type { ChatMessage, MarkPart, PageRect, Session, ShelfDocument, ShelfExercise, ShelfMarkKind } from '@/types';


const isPdf = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
const baseName = (name: string) => name.replace(/\.[^.]+$/, '').trim() || 'Untitled';

/**
 * Puts a PDF in the library, in a folder of its own named after it, inside `parentId` (null: the
 * top level). Throws when the file can't be read as a PDF.
 */
export async function addToShelf(file: File, parentId: string | null = null): Promise<ShelfDocument> {
  if (!isPdf(file)) throw new Error('Not a PDF');
  const pdf = await openPdf(file);
  try {
    const now = Date.now();
    const id = uuidv4();
    const document: ShelfDocument = {
      id, title: baseName(file.name), file, pageCount: pdf.numPages,
      cover: await renderCover(pdf).catch(() => null), lastPage: 1, exercises: [], createdAt: now, updatedAt: now, folderId: bookFolderId(id),
    };
    await saveFolder({ ...bookFolder(document, now), parentId });
    await saveShelfDocument(document);
    return document;
  } finally { void pdf.loadingTask.destroy(); }
}

/** A board picture is stored at most this many pixels a side (twice the page's width): a photo stays small. */
export const MAX_BOARD_PICTURE = 1920;

/** A picture of a file for a problem board's figure, or for a board (`maxSide`): an image, or a PDF's first page (PNG, base64). */
export async function problemImageFromFile(file: File, maxSide = Infinity): Promise<string> {
  if (!isPdf(file)) return imageFileToPng(file, maxSide);
  const pdf = await openPdf(file);
  try { return await pageImage(pdf, 1, maxSide); } finally { void pdf.loadingTask.destroy(); }
}

/** Whether a mark is a note page (a Notes board) rather than an exercise. */
export const isNote = (mark: ShelfExercise) => mark.kind === 'note';

/** The problem text, or a note page's topic (and, cut to 50 characters, the board's title); the marked region goes with it as the problem image. */
export const exerciseStatement = (document: Pick<ShelfDocument, 'title'>, exercise: Pick<ShelfExercise, 'label' | 'page' | 'pageLabel'>) =>
  `${exercise.label} · ${document.title}, p. ${exercise.pageLabel ?? exercise.page}`;

/** The mark with its page's printed number, when the PDF records one that isn't just its place in the file. */
export function withPageLabel(mark: ShelfExercise, labels: string[] | null): ShelfExercise {
  const name = pageName(labels, mark.page);
  if (name === (mark.pageLabel ?? String(mark.page))) return mark;
  const labelled: ShelfExercise = { ...mark, pageLabel: name };
  if (name === String(mark.page)) delete labelled.pageLabel;
  return labelled;
}

/** A saved board with `mark`'s name and page as they are now (one that doesn't hold the mark is left as it is). */
const namedOn = <T extends Pick<Session, 'title' | 'problemStatement' | 'problems' | 'currentProblem'>>(board: T, document: ShelfDocument, mark: ShelfExercise): T =>
  (!board.problems && mark.boardOf ? board : withProblemNamed(board, mark.id, mark.label, exerciseStatement(document, mark)));

/** Saves the work waiting in a board's recovery copy, if any, so a change to the saved board isn't undone by it (or drops it). */
async function saveWaitingWork(id: string) {
  const waiting = hasRecoveryCopy(id) ? await loadRecoveredSession(id) : undefined;
  if (waiting) await saveRecoverableSession(waiting);
}

/**
 * Gives marks made before printed page numbers were kept theirs, and their saved boards the same
 * number (not work on them, so they keep their place in "Last worked on"). Returns the document,
 * the same one when there was nothing to do.
 */
export async function labelMarkPages(document: ShelfDocument, labels: string[] | null): Promise<ShelfDocument> {
  const exercises = document.exercises.map((mark) => withPageLabel(mark, labels));
  const changed = exercises.filter((mark, index) => mark !== document.exercises[index]);
  if (changed.length === 0) return document;
  const updated = { ...document, exercises };
  for (const mark of changed) {
    const id = markBoardId(document, mark);
    await saveWaitingWork(id);
    await changeSession(id, (board) => namedOn(board, document, mark));
  }
  await saveShelfDocument(updated);
  return updated;
}

/** Every box of a mark, in order: its own, then the rest on later pages. */
export const markParts = (mark: Pick<ShelfExercise, 'page' | 'rect' | 'more'>): MarkPart[] => [{ page: mark.page, rect: mark.rect }, ...(mark.more ?? [])];

/** The picture of a mark for its board and the tutor: its box, or all its boxes stacked. */
export const cropMark = (pdf: PDFDocumentProxy, mark: Pick<ShelfExercise, 'page' | 'rect' | 'more'>) => cropParts(pdf, markParts(mark));

/** The marks with a box on `page`, each shown with that box (a continued exercise shows on both pages). */
export function marksOn(document: ShelfDocument, page: number): ShelfExercise[] {
  return document.exercises.flatMap((mark) => markParts(mark).filter((part) => part.page === page).map((part) => (part.page === mark.page && part.rect === mark.rect ? mark : { ...mark, page: part.page, rect: part.rect })));
}

/** The session a mark is worked on: its own board, or the board it was added to. */
export const markBoardId = (document: Pick<ShelfDocument, 'id'>, mark: Pick<ShelfExercise, 'id' | 'boardOf'>) => shelfSessionId(document.id, boardMarkOf(mark));

/**
 * Makes sure an exercise or note page has its board, creating it with a picture of the marked region
 * if needed (filed in `folderId`; unset: its book's folder). Returns the board's id.
 */
export async function ensureExerciseBoard(pdf: PDFDocumentProxy, document: ShelfDocument, exercise: ShelfExercise, chatHistory: ChatMessage[] = [], folderId?: string | null) {
  const id = markBoardId(document, exercise);
  if (await loadSession(id)) return id;
  const now = Date.now();
  const problemStatement = exerciseStatement(document, exercise);
  const problemImage = await cropMark(pdf, exercise);
  await saveSession({
    id, title: problemStatement.slice(0, 50), problemStatement, problemImage,
    canvasStrokes: [], canvasDocument: null, canvasImageBlob: null, chatHistory, createdAt: now, updatedAt: now,
    isSolved: false, sessionType: isNote(exercise) ? 'note' : 'problem', ...(folderId !== undefined ? { folderId } : {}),
    // An added exercise whose board is gone gets one again, still named for the mark it was added to.
    ...(exercise.boardOf ? { problems: [{ id: exercise.id, label: exercise.label, problemStatement, problemImage, isSolved: false }], currentProblem: exercise.id } : {}),
  });
  return id;
}

/**
 * Marks a region of a page as an exercise or a note page, with its own board (starting with
 * `chatHistory`, as when a question about the page is saved as a note page). With `folder`, the
 * board is filed there (a folder other than the book's) and the next mark starts on it. With
 * `boardOf`, an exercise goes on that mark's board instead, which the open board adds it to (no
 * board is made here). `more` is the rest of an exercise continued on later pages. Returns the updated document.
 */
export async function markExercise(
  pdf: PDFDocumentProxy, document: ShelfDocument, page: number, rect: PageRect, label: string, kind: ShelfMarkKind = 'exercise',
  chatHistory: ChatMessage[] = [], folder?: string, boardOf?: string, more: MarkPart[] = [],
): Promise<{ document: ShelfDocument; exercise: ShelfExercise }> {
  const labels = await pdf.getPageLabels().catch(() => null);
  const exercise: ShelfExercise = withPageLabel({
    id: uuidv4(), ...(kind === 'note' ? { kind } : {}), label: label.trim() || nextLabel(document, kind), page, rect, createdAt: Date.now(),
    ...(boardOf ? { boardOf } : {}), ...(more.length ? { more } : {}),
  }, labels);
  const ownFolder = !folder || folder === document.folderId;
  if (!boardOf) await ensureExerciseBoard(pdf, document, exercise, chatHistory, ownFolder ? undefined : folder);
  const updated: ShelfDocument = { ...document, exercises: [...document.exercises, exercise], updatedAt: Date.now() };
  if (folder !== undefined) {
    if (ownFolder) delete updated.markFolderId;
    else updated.markFolderId = folder;
  }
  await saveShelfDocument(updated);
  return { document: updated, exercise };
}

/** Renames a mark (its board's problem text follows, `exerciseStatement`). Returns the updated document. */
export async function renameMark(document: ShelfDocument, markId: string, label: string): Promise<ShelfDocument> {
  const name = label.trim();
  if (!name) return document;
  const updated = {
    ...document, updatedAt: Date.now(),
    exercises: document.exercises.map((item) => (item.id === markId ? { ...item, label: name } : item)),
  };
  await saveShelfDocument(updated);
  return updated;
}

/**
 * Renames a mark from Home, where its board isn't open: the mark and its saved board together, so
 * the reader, the tutor and Home all have the one name.
 */
export async function renameMarkedBoard(document: ShelfDocument, markId: string, label: string) {
  if (!label.trim()) return;
  const updated = await renameMark(document, markId, label);
  const mark = updated.exercises.find((item) => item.id === markId);
  if (!mark) return;
  const id = markBoardId(updated, mark);
  await saveWaitingWork(id);
  await changeSession(id, (board) => {
    const named = { ...namedOn(board, updated, mark), updatedAt: Date.now() };
    delete named.customTitle;
    return named;
  });
}

/** Sets the first page the tutor reads for an exercise (0 for none). Returns the updated document. */
export async function setReadFrom(document: ShelfDocument, exerciseId: string, readFrom: number): Promise<ShelfDocument> {
  const updated = {
    ...document, updatedAt: Date.now(),
    exercises: document.exercises.map((item) => (item.id === exerciseId ? { ...item, readFrom } : item)),
  };
  await saveShelfDocument(updated);
  return updated;
}

/** A name for the next mark: one past the highest "Exercise N" (or "Note N") so far. */
export function nextLabel(document: ShelfDocument, kind: ShelfMarkKind = 'exercise') {
  const word = kind === 'note' ? 'Note' : 'Exercise';
  const pattern = new RegExp(`^${word} (\\d+)$`);
  const numbers = document.exercises.map((item) => Number(pattern.exec(item.label)?.[1] ?? 0));
  return `${word} ${Math.max(0, ...numbers) + 1}`;
}

async function deleteBoard(id: string) {
  await deleteSession(id);
  discardRecoveryCopy(id);
}

/**
 * Removes a marked exercise or note page, and its board unless other exercises are on it: then it
 * only leaves the board's list (its picture and work stay on the board).
 */
export async function unmarkExercise(document: ShelfDocument, exerciseId: string): Promise<ShelfDocument> {
  const mark = document.exercises.find((item) => item.id === exerciseId);
  const updated = { ...document, exercises: document.exercises.filter((item) => item.id !== exerciseId), updatedAt: Date.now() };
  await saveShelfDocument(updated);
  if (!mark) return updated;
  const id = markBoardId(document, mark);
  if (!updated.exercises.some((item) => sameBoard(item, mark))) { await deleteBoard(id); return updated; }
  const board = await loadSession(id);
  const without = board && withoutProblem(board, exerciseId);
  if (board && without !== board) await saveSession({ ...without!, updatedAt: Date.now() });
  return updated;
}

/** Deletes a book's board with every mark on it (Delete on Home). */
export async function removeMarkedBoard(document: ShelfDocument, boardId: string): Promise<ShelfDocument> {
  const updated = { ...document, exercises: document.exercises.filter((item) => markBoardId(document, item) !== boardId), updatedAt: Date.now() };
  await saveShelfDocument(updated);
  await deleteBoard(boardId);
  return updated;
}

/** Removes a PDF from the Shelf with every exercise board marked on it. */
export async function removeFromShelf(document: ShelfDocument) {
  await deleteShelfDocument(document.id);
  for (const exercise of document.exercises) discardRecoveryCopy(markBoardId(document, exercise));
}

/** Ids of the document's exercises marked solved on their boards (note pages aren't solved). */
export async function solvedExercises(document: ShelfDocument): Promise<string[]> {
  const exercises = document.exercises.filter((item) => !isNote(item));
  const boards = new Map(await Promise.all([...new Set(exercises.map((item) => markBoardId(document, item)))]
    .map(async (id) => [id, await loadSession(id)] as const)));
  return exercises.filter((item) => markSolved(boards.get(markBoardId(document, item)), item.id)).map((item) => item.id);
}
