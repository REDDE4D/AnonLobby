// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';

interface SecretRevealProps {
  value: string;
}

export function SecretReveal({ value }: SecretRevealProps) {
  const [revealed, setRevealed] = useState(false);
  return (
    <span className="inline-flex items-center gap-2">
      <span className="font-mono">{revealed ? value : '••••••'}</span>
      <button
        type="button"
        onClick={() => setRevealed((v) => !v)}
        className="text-xs text-blue-600 dark:text-blue-300 underline"
        aria-label={revealed ? 'Hide value' : 'Reveal value'}
      >
        {revealed ? 'Hide' : 'Reveal'}
      </button>
    </span>
  );
}
