/** Sites the window links to: Riot's developer portal, the augment data and FFmpeg's license and source. */
const KNOWN_HOSTS = new Set(['developer.riotgames.com', 'arammayhem.com', 'www.gnu.org', 'github.com'])

/**
 * Whether a link may be handed to the default browser. Some links come from downloaded data (the
 * augment combos), so only https links to the known sites leave the app.
 */
export function isKnownExternalUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && KNOWN_HOSTS.has(parsed.hostname)
  } catch {
    return false
  }
}
