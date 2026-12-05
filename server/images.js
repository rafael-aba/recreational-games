// Looks up a character's picture on English Wikipedia (the article's lead image) and caches the URL.
// Browsers load the picture straight from Wikimedia; nothing is downloaded or stored here.
// If the server has no internet access, lookups fail quietly and the game shows names only.

const API = 'https://en.wikipedia.org/w/api.php';
const USER_AGENT = 'GameNight/1.0 (self-hosted party game)';
const cache = new Map();

export function characterImage(title) {
  if (!cache.has(title)) {
    const lookup = fetchImage(title).then((url) => {
      if (!url) cache.delete(title); // retry next time instead of caching a failure
      return url;
    });
    cache.set(title, lookup);
  }
  return cache.get(title);
}

async function fetchImage(title) {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    redirects: '1',
    prop: 'pageimages',
    piprop: 'thumbnail',
    pithumbsize: '500',
    pilicense: 'any',
    titles: title,
  });
  try {
    const response = await fetch(`${API}?${params}`, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const data = await response.json();
    const source = data?.query?.pages?.[0]?.thumbnail?.source;
    if (!source) return null;
    const url = new URL(source);
    if (!url.hostname.endsWith('.wikimedia.org')) return null;
    url.search = '';
    return url.toString();
  } catch {
    return null;
  }
}
