'use client';

import type { AutosaveStatus, SessionType, TutorProblem } from '@/types';
import AppBar from './AppBar';
import SaveStatus from './SaveStatus';

interface Props {
  onNew: (type: SessionType, tutorProblem?: TutorProblem) => void;
  saveStatus: AutosaveStatus;
  onSave: () => Promise<unknown>;
  /** A tutor reply is streaming in; leaving or starting a new board would lose it. */
  isStreaming: boolean;
}

/** The app bar on a free board, with its save status. */
export default function TopBar({ onNew, saveStatus, onSave, isStreaming }: Props) {
  return (
    // Save before leaving, so Home lists the latest work.
    <AppBar place="board" onNew={onNew} locked={isStreaming} beforeLeave={onSave}>
      <SaveStatus status={saveStatus} onSave={onSave} />
    </AppBar>
  );
}
