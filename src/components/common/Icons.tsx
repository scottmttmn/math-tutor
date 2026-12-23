import type { ReactNode } from 'react';
import type { Paper, SessionType } from '@/types';

// Line icons drawn in the current text color, so they read the same on an e-ink screen.
function Icon({ size = 16, children }: { size?: number; children: ReactNode }) {
  return (
    <svg width={`${size / 16}rem`} height={`${size / 16}rem`} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      {children}
    </svg>
  );
}

/** A question, not a ticked box: a tick means Solved. */
export function ProblemIcon() {
  return <Icon><rect x="2" y="2" width="12" height="12" rx="2" /><path d="M6.2 6.3a1.8 1.8 0 1 1 2.6 1.6c-.6.3-.8.6-.8 1.2M8 11.3v.1" /></Icon>;
}

export function NotesIcon({ size }: { size?: number } = {}) {
  return <Icon size={size}><rect x="2.5" y="1.5" width="11" height="13" rx="1.5" /><path d="M5 5h6M5 8h6M5 11h4" /></Icon>;
}

/** Anything on the Shelf: a PDF. */
export function ShelfIcon() {
  return <Icon><path d="M3.5 1.5h6l3 3v10h-9z" /><path d="M9.5 1.5v3h3M5.5 8h5M5.5 10.5h5" /></Icon>;
}

/** A folder in the library. */
export function FolderIcon({ size }: { size?: number } = {}) {
  return <Icon size={size}><path d="M1.5 4a1 1 0 0 1 1-1h3.5l1.5 1.5h6a1 1 0 0 1 1 1V12.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" /></Icon>;
}

/** The tutor's mark; only the tutor uses it, always in the tutor color. */
export function TutorIcon() {
  return <Icon><path d="M14 10a2 2 0 0 1-2 2H6l-3.5 2.5V4a2 2 0 0 1 2-2H12a2 2 0 0 1 2 2z" /></Icon>;
}

export function HomeIcon() {
  return <Icon><path d="M2 7.5L8 2.5l6 5M3.5 6.5v7h9v-7" /></Icon>;
}

export function GearIcon() {
  return (
    <Icon>
      <circle cx="8" cy="8" r="2.2" />
      <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" />
    </Icon>
  );
}

export function FullScreenIcon() {
  return <Icon><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" /></Icon>;
}

export function CloseIcon() {
  return <Icon><path d="M4 4l8 8M12 4l-8 8" /></Icon>;
}

const CHEVRONS = { left: 'm10 3-5 5 5 5', right: 'm6 3 5 5-5 5', up: 'm3 10 5-5 5 5', down: 'm3 6 5 5 5-5' };

export function ChevronIcon({ direction }: { direction: 'left' | 'right' | 'up' | 'down' }) {
  return <Icon size={20}><path d={CHEVRONS[direction]} /></Icon>;
}

export function PenIcon() {
  return <Icon size={20}><path d="m3 10 7.5-7.5a1.4 1.4 0 0 1 2 2L5 12l-3 1zM9 4l3 3" /></Icon>;
}

export function HighlightIcon() {
  return <Icon size={20}><path d="m5 8 5-6 4 4-6 5zM5 8l-2 3 2 2 3-2M2 14h10" /></Icon>;
}

export function EraserIcon() {
  return <Icon size={20}><path d="m2 9 7-7 5 5-7 7H5zM6 5l5 5M7 14h7" /></Icon>;
}

export function UndoIcon() {
  return <Icon size={20}><path d="M2 7h7a4 4 0 0 1 0 8M2 7l4-4M2 7l4 4" /></Icon>;
}

export function RedoIcon() {
  return <Icon size={20}><path d="M14 7H7a4 4 0 0 0 0 8M14 7l-4-4M14 7l-4 4" /></Icon>;
}

/** The page's edges with arrows out to them: back to the width the page is written at. */
export function FitWidthIcon() {
  return <Icon size={20}><path d="M2 3v10M14 3v10M4.5 8h7M6.5 6l-2 2 2 2M9.5 6l2 2-2 2" /></Icon>;
}

/** A dashed loop, for the lasso. */
export function LassoIcon() {
  return <Icon size={20}><path d="M8 2c3.3 0 6 2 6 4.5S11.3 11 8 11 2 9 2 6.5 4.7 2 8 2z" strokeDasharray="2 2" /><path d="M5 10.5c-1 1.5 0 3 1.5 3.5" /></Icon>;
}

/** Select part of a page to copy: a dashed box. */
export function SelectBoxIcon() {
  return <Icon size={20}><path d="M2.5 2.5h11v11h-11z" strokeDasharray="2 2" /></Icon>;
}

/** Mark an exercise or a passage: a box's corners. */
export function MarkIcon() {
  return <Icon size={20}><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10M6 8h4M8 6v4" /></Icon>;
}

/** Paste: a clipboard. */
export function PasteIcon() {
  return <Icon size={20}><path d="M5.5 2.5h-2v12h9v-12h-2M5.5 1.5h5v2.5h-5zM5.5 7.5h5M5.5 10.5h3.5" /></Icon>;
}

export function ListIcon() {
  return <Icon size={20}><path d="M6 4h8M6 8h8M6 12h8M2 4h.5M2 8h.5M2 12h.5" /></Icon>;
}

/** The current sheet, with the same ruling as the board. */
export function PaperIcon({ paper, size = 20 }: { paper: Paper; size?: number }) {
  return <Icon size={size}>
    <rect x="2.5" y="1.5" width="11" height="13" rx="1" />
    {paper !== 'blank' && <path d="M4.5 5h7M4.5 8h7M4.5 11h7" strokeWidth="0.8" />}
    {paper === 'grid' && <path d="M6 3.5v9M9 3.5v9" strokeWidth="0.8" />}
  </Icon>;
}

/** A sweep, distinct from the drawing eraser and the library's delete actions. */
export function BroomIcon() {
  return <Icon size={20}><path d="m13.5 1.5-6 7M5.5 7.5l4 3-3 4-5-4zM5.5 10l-2 2M7.5 11.5l-2 2M10 14h4" /></Icon>;
}

export function KindIcon({ type }: { type: SessionType }) {
  return type === 'note' ? <NotesIcon /> : <ProblemIcon />;
}

/** Solved: a filled ink check, the same everywhere (no green). */
export function SolvedCheck({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className="shrink-0">
      <circle cx="8" cy="8" r="8" fill="currentColor" />
      <path d="M4.5 8.3l2.3 2.2 4.7-5" fill="none" stroke="white" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Not yet solved: the same check, as an outline. */
export function UnsolvedCheck({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <circle cx="8" cy="8" r="7" />
      <path d="M4.5 8.3l2.3 2.2 4.7-5" />
    </svg>
  );
}

/** Favorite: a star, filled in ink once starred (no color). */
export function FavoriteStar({ filled = false, size = 16 }: { filled?: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <path d="M8 1.6l1.95 4.1 4.45.55-3.28 3.08.85 4.42L8 11.58l-3.97 2.17.85-4.42L1.6 6.25l4.45-.55z" />
    </svg>
  );
}

/** Copy: two overlapping sheets. */
export function CopyIcon({ size = 18 }: { size?: number }) {
  return <Icon size={size}><rect x="5.5" y="5.5" width="8" height="8.5" rx="1.2" /><path d="M10.5 3.2V3a1 1 0 0 0-1-1H3.2a1 1 0 0 0-1 1v7.3a1 1 0 0 0 1 1h.3" /></Icon>;
}

/** Delete: a bin. */
export function TrashIcon({ size = 18 }: { size?: number }) {
  return <Icon size={size}><path d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9.5a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9L12 4M6.8 6.8v4.8M9.2 6.8v4.8" /></Icon>;
}

/** New page: a sheet with a plus. */
export function NewPageIcon({ size = 20 }: { size?: number }) {
  return <Icon size={size}><path d="M4 2h5.5L12 4.5V14H4zM8 7v5M5.5 9.5h5" /></Icon>;
}
