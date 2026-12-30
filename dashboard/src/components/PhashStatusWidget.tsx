// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { getPhashStatusDistribution } from '../api/statsApi';
import { Card } from './ui';

/**
 * Renders the distribution of `files.phash_status` as five horizontal bars.
 *
 * Categories:
 *   computed   — pHash successfully written (image: phash, video: frame_hashes)
 *   pending    — job enqueued, worker hasn't finished yet
 *   failed     — terminal error (download, decode, or hash failure)
 *   skipped    — non-hashable type (text, sticker, etc.) or oversized
 *   null       — pre-Phase 2 rows, or rows where the enqueue site failed before
 *                marking 'pending' (recovery: backfill script)
 */
const PhashStatusWidget: React.FC = () => {
  const { data, isLoading, error } = useQuery({
    queryKey: ['phash-distribution'],
    queryFn: getPhashStatusDistribution,
    // No automatic refetch — this is a coarse health indicator.
    staleTime: 60 * 1000,
  });

  if (isLoading) {
    return (
      <Card>
        <h3 className="text-lg font-semibold mb-3">Perceptual Hash Coverage</h3>
        <p className="text-sm text-gray-500">Loading…</p>
      </Card>
    );
  }
  if (error || !data) {
    return (
      <Card>
        <h3 className="text-lg font-semibold mb-3">Perceptual Hash Coverage</h3>
        <p className="text-sm text-red-500">Failed to load</p>
      </Card>
    );
  }

  const total = data.total || 1;
  const rows: Array<{ key: string; label: string; count: number; colour: string }> = [
    { key: 'computed', label: 'computed', count: data.computed, colour: 'bg-green-500' },
    { key: 'pending',  label: 'pending',  count: data.pending,  colour: 'bg-yellow-500' },
    { key: 'failed',   label: 'failed',   count: data.failed,   colour: 'bg-red-500' },
    { key: 'skipped',  label: 'skipped',  count: data.skipped,  colour: 'bg-gray-400' },
    { key: 'null',     label: 'null',     count: data.null,     colour: 'bg-gray-300' },
  ];

  return (
    <Card>
      <h3 className="text-lg font-semibold mb-3">Perceptual Hash Coverage</h3>
      <p className="text-xs text-gray-500 mb-3">
        Distribution of {data.total.toLocaleString()} file rows by{' '}
        <code>phash_status</code>.
      </p>
      <div className="space-y-2">
        {rows.map((row) => {
          const pct = (row.count / total) * 100;
          return (
            <div key={row.key} className="flex items-center gap-3 text-sm">
              <span className="w-20 text-right text-gray-600">{row.label}</span>
              <div className="flex-1 bg-gray-100 rounded h-4 overflow-hidden">
                <div
                  className={`h-full ${row.colour}`}
                  style={{ width: `${Math.max(pct, 0.3)}%` }}
                  title={`${row.count.toLocaleString()} (${pct.toFixed(1)}%)`}
                />
              </div>
              <span className="w-24 text-right text-gray-700 tabular-nums">
                {row.count.toLocaleString()} ({pct.toFixed(1)}%)
              </span>
            </div>
          );
        })}
      </div>
    </Card>
  );
};

export default PhashStatusWidget;
