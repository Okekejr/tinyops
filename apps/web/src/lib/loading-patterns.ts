/**
 * Loading Pattern Taxonomy
 *
 * Tier 1 — Silent: Background refresh, polling, revalidation.
 *   Pattern: Spinning refresh icon only, no skeleton. Duration <1s expected.
 *   Example: Analytics 60s poll, notification unread count poll.
 *
 * Tier 2 — Inline: Secondary data, period changes, cell-level updates.
 *   Pattern: Per-cell/per-widget shimmer OR stale-while-revalidate (old data at 60% opacity).
 *   Duration 1-3s expected.
 *   Example: Webhook delivery batch, analytics period switch.
 *
 * Tier 3 — Structural: First load, no cache available.
 *   Pattern: Full skeleton matching final layout. Duration 2-5s expected.
 *   Example: Initial rules page load, initial analytics load.
 *
 * Rule: Never use Tier 3 for what should be Tier 1 or 2.
 * Anti-pattern: Wiping visible data on a background refresh or period change.
 */
export type LoadingTier = 'silent' | 'inline' | 'structural';
