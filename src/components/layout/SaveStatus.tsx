import type { AutosaveStatus } from '@/types';

interface Props {
  status: AutosaveStatus;
  onSave: () => Promise<unknown>;
}

/** Every board's save status in the app bar. Boards save themselves; this only reports it, or offers a retry after a failure. */
export default function SaveStatus({ status, onSave }: Props) {
  if (status === 'error') {
    return (
      <button
        onClick={() => void onSave()}
        className="min-h-11 px-3 text-sm font-medium text-red-700 border border-red-700 bg-white rounded-lg hover:bg-red-50"
        title="Your latest changes aren't saved"
      >
        Couldn&apos;t save · Retry
      </button>
    );
  }
  return (
    <span role="status" className="w-14 text-center text-xs text-gray-500">
      {status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved' : ''}
    </span>
  );
}
