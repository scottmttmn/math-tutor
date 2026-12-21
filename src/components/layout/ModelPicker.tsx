'use client';

import { useState } from 'react';
import type { ModelCatalog } from '@/hooks/useProviderModels';
import type { ProviderModel } from '@/types';

const TYPE_A_NAME = '__type';
const FIELD = 'w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-gray-900';

/** The listed model a saved name means: itself, Ollama's `:latest`, or the dated copy of a Claude alias. */
function listedModel(models: ProviderModel[], model: string): ProviderModel | undefined {
  return models.find(({ id }) => id === model)
    ?? models.find(({ id }) => id === `${model}:latest` || (id.startsWith(`${model}-`) && /^\d{8}$/.test(id.slice(model.length + 1))));
}

interface Props {
  model: string;
  catalog: ModelCatalog;
  onChange: (model: string) => void;
  /** The provider doesn't say which of its models read pictures. */
  readsImagesUnknown: boolean;
}

/** The provider's own list of models, or a name to type while there is no list. */
export default function ModelPicker({ model, catalog, onChange, readsImagesUnknown }: Props) {
  const [typing, setTyping] = useState(false);
  const models = catalog.models?.length ? catalog.models : null;
  const listed = models && listedModel(models, model);

  return (
    <div className="mb-4">
      {models && !typing ? (
        <select
          id="tutor-model"
          value={listed?.id ?? model}
          onChange={(e) => { if (e.target.value === TYPE_A_NAME) setTyping(true); else onChange(e.target.value); }}
          className={FIELD}
        >
          {!listed && <option value={model}>{model ? `${model} (not listed by the provider)` : 'Choose a model'}</option>}
          {models.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          <option value={TYPE_A_NAME}>Type a name…</option>
        </select>
      ) : (
        <input
          id="tutor-model"
          type="text"
          value={model}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Model name"
          className={FIELD}
        />
      )}
      {models && typing && (
        <button onClick={() => setTyping(false)} className="min-h-11 text-xs text-gray-700 underline">Choose from the list</button>
      )}
      {catalog.isLoading && <p className="mt-1 text-xs text-gray-500">Loading the provider&apos;s models…</p>}
      {catalog.error && <p className="mt-1 text-xs text-gray-600">Couldn&apos;t list the models. {catalog.error}</p>}
      {readsImagesUnknown && <p className="mt-1 text-xs text-gray-500">The tutor sends pictures of your board, so pick a model that reads images.</p>}
    </div>
  );
}
