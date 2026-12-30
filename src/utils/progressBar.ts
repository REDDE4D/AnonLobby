// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Progress Bar Utility
 *
 * Provides visual progress indicators for long-running operations
 */

/**
 * Create a visual progress bar using unicode block characters
 *
 * @param current - Current progress (e.g., 58)
 * @param total - Total items (e.g., 200)
 * @param width - Width of the progress bar in characters (default: 15)
 * @param showPercentage - Whether to show percentage (default: true)
 * @param startTime - Optional start time to calculate ETA
 * @returns Formatted progress bar string
 *
 * Example output: [███████▓░░░░░░░░] 58/200 (29%) • ETA: 12s
 */
export function createProgressBar(
  current: number,
  total: number,
  width: number = 15,
  showPercentage: boolean = true,
  startTime?: number
): string {
  // Ensure current doesn't exceed total
  const safeCurrent = Math.min(current, total);
  const percent = total > 0 ? safeCurrent / total : 0;

  // Calculate filled blocks
  const filled = Math.floor(percent * width);

  // Calculate partial block (0-2 for ▓ variants)
  const partialProgress = (percent * width) - filled;
  const partial = Math.floor(partialProgress * 3);

  // Calculate empty blocks
  const hasPartial = partial > 0;
  const empty = width - filled - (hasPartial ? 1 : 0);

  // Unicode block characters: empty, partial levels, filled
  const emptyChar = '░';
  const partialChars = ['░', '▒', '▓']; // Light -> Medium -> Heavy
  const filledChar = '█';

  // Build the bar
  const bar =
    filledChar.repeat(filled) +
    (hasPartial ? partialChars[partial] : '') +
    emptyChar.repeat(Math.max(0, empty));

  // Build the count string
  const count = `${safeCurrent}/${total}`;

  // Add percentage if requested
  const percentage = showPercentage ? ` (${Math.floor(percent * 100)}%)` : '';

  // Calculate ETA if start time provided
  let eta = '';
  if (startTime && safeCurrent > 0 && safeCurrent < total) {
    const elapsed = Date.now() - startTime;
    const rate = safeCurrent / elapsed; // items per ms
    const remaining = total - safeCurrent;
    const etaMs = remaining / rate;

    if (etaMs < 60000) {
      // Less than 1 minute
      eta = ` • ETA: ${Math.ceil(etaMs / 1000)}s`;
    } else {
      // 1 minute or more
      const minutes = Math.ceil(etaMs / 60000);
      eta = ` • ETA: ${minutes}m`;
    }
  }

  return `[${bar}] ${count}${percentage}${eta}`;
}

/**
 * Create a completion status message with success/failure counts
 *
 * @param success - Number of successful operations
 * @param failed - Number of failed operations
 * @param total - Total operations
 * @returns Formatted status string
 *
 * Example output: ✓ 195 delivered • ✗ 5 failed (200 total)
 */
export function createCompletionStatus(
  success: number,
  failed: number,
  total: number
): string {
  const parts: string[] = [];

  if (success > 0) {
    parts.push(`✓ ${success} delivered`);
  }

  if (failed > 0) {
    parts.push(`✗ ${failed} failed`);
  }

  const status = parts.join(' • ');
  const totalText = total > 0 ? ` (${total} total)` : '';

  return status + totalText;
}

/**
 * Determine if progress update should be sent based on current position
 * Updates more frequently at start/end, less frequently in middle
 *
 * @param current - Current position
 * @param total - Total items
 * @param lastUpdate - Last update position
 * @returns true if should update
 */
export function shouldUpdateProgress(
  current: number,
  total: number,
  lastUpdate: number
): boolean {
  // Always update on first and last
  if (current === 1 || current === total) {
    return true;
  }

  // Update every 5% or every 10 items, whichever is more frequent
  const percentThreshold = Math.max(Math.floor(total * 0.05), 10);
  const itemsSinceLastUpdate = current - lastUpdate;

  return itemsSinceLastUpdate >= percentThreshold;
}
