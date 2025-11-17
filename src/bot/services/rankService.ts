/**
 * Rank service - maps reputation to rank emoji
 */

export interface RankInfo {
  emoji: string;
  name: string;
  minReputation: number;
  maxReputation: number;
}

const RANKS: RankInfo[] = [
  { emoji: "🔰", name: "Newcomer", minReputation: 0, maxReputation: 9 },
  { emoji: "📗", name: "Beginner", minReputation: 10, maxReputation: 24 },
  { emoji: "📘", name: "Novice", minReputation: 25, maxReputation: 49 },
  { emoji: "🥉", name: "Bronze I", minReputation: 50, maxReputation: 99 },
  { emoji: "🥉", name: "Bronze II", minReputation: 100, maxReputation: 149 },
  { emoji: "🥈", name: "Silver I", minReputation: 150, maxReputation: 199 },
  { emoji: "🥈", name: "Silver II", minReputation: 200, maxReputation: 299 },
  { emoji: "🥈", name: "Silver III", minReputation: 300, maxReputation: 399 },
  { emoji: "🥇", name: "Gold I", minReputation: 400, maxReputation: 499 },
  { emoji: "🥇", name: "Gold II", minReputation: 500, maxReputation: 649 },
  { emoji: "🥇", name: "Gold III", minReputation: 650, maxReputation: 799 },
  { emoji: "🏆", name: "Platinum I", minReputation: 800, maxReputation: 999 },
  { emoji: "🏆", name: "Platinum II", minReputation: 1000, maxReputation: 1249 },
  { emoji: "💎", name: "Diamond I", minReputation: 1250, maxReputation: 1499 },
  { emoji: "💎", name: "Diamond II", minReputation: 1500, maxReputation: 1999 },
  { emoji: "👑", name: "Master I", minReputation: 2000, maxReputation: 2499 },
  { emoji: "👑", name: "Master II", minReputation: 2500, maxReputation: 2999 },
  { emoji: "⭐", name: "Legend", minReputation: 3000, maxReputation: 4999 },
  { emoji: "🌟", name: "Mythic", minReputation: 5000, maxReputation: 7499 },
  { emoji: "💫", name: "Divine", minReputation: 7500, maxReputation: Infinity },
];

/**
 * Get rank emoji for a given reputation score
 */
export function getRankEmoji(reputation: number): string {
  const rank = RANKS.find(
    (r) => reputation >= r.minReputation && reputation <= r.maxReputation
  );
  return rank?.emoji || "🥉";
}

/**
 * Get full rank info for a given reputation score
 */
export function getRankInfo(reputation: number): RankInfo {
  const rank = RANKS.find(
    (r) => reputation >= r.minReputation && reputation <= r.maxReputation
  );
  return rank || RANKS[0];
}

/**
 * Get all available ranks
 */
export function getAllRanks(): RankInfo[] {
  return RANKS;
}

/**
 * Calculate reputation points for media items
 * Each media item grants 1 reputation point
 */
export function calculateMediaReputation(mediaCount: number): number {
  return mediaCount;
}
