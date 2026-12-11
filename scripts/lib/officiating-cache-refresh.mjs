// Refresh challenge-dependent summaries before the larger category aggregates.
export const OFFICIATING_CACHE_ORDER = [
  "nba_authoritative_coach_challenge_events_cache",
  "nba_officiating_overview_rollups_cache",
  "nba_official_profiles_cache",
  "nba_team_profiles_cache",
  "nba_official_call_category_rollups_cache",
  "nba_team_call_category_rollups_cache",
  "nba_team_official_net_call_rollups_cache",
];

export async function refreshOfficiatingCaches(refresh) {
  const result = { refreshed: [], failures: [] };
  for (const cache of OFFICIATING_CACHE_ORDER) {
    try { await refresh(cache); result.refreshed.push(cache); }
    catch (error) { result.failures.push({ cache, error: error.message }); }
  }
  return result;
}
