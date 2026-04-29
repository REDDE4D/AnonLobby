// AUTO-DECOMPILED from server dist/ for v3.17.1 recovery.
// Original TypeScript source was lost; this is reconstructed from compiled JavaScript.
// You will need to: (a) restore type annotations, (b) clean up tsc-generated patterns,
// (c) reformat to match codebase style, (d) verify imports against the rest of the tree.

/**
 * Stable-partition recipients within each role_id group: boosted users first,
 * non-boosted second. Tier order itself (the order role_id groups appear in
 * the input) is preserved.
 *
 * The input is expected to be pre-sorted by relay_priority (i.e. the order
 * returned by getRecipientsForRelay), so adjacent recipients sharing the
 * same role_id form a contiguous tier. Distinct role_ids are never merged
 * even if they share a relay_priority — this keeps the existing role
 * priority guarantee strictly intact.
 */
export function reorderForConversation(recipients, boostedIds) {
    if (boostedIds.size === 0)
        return recipients;
    const result = [];
    let i = 0;
    while (i < recipients.length) {
        const tierRoleId = recipients[i].role_id;
        const boosted = [];
        const others = [];
        while (i < recipients.length && recipients[i].role_id === tierRoleId) {
            const r = recipients[i];
            if (boostedIds.has(r.id)) {
                boosted.push(r);
            }
            else {
                others.push(r);
            }
            i++;
        }
        result.push(...boosted, ...others);
    }
    return result;
}