/**
 * iTunes Search API service.
 * Public API, no auth required. ~20 req/min limit.
 */
const { limiters } = require('./rateLimiter');

const FETCH_TIMEOUT = 15000;

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Search iTunes for album artwork.
 * @param {string} artist
 * @param {string} album
 * @returns {Promise<{buffer: Buffer, mime: string, source: string}|null>}
 */
async function searchCoverArt(artist, album) {
  try {
    return await limiters.itunes.execute(async () => {
      const term = encodeURIComponent(`${artist} ${album}`);
      const url = `https://itunes.apple.com/search?term=${term}&entity=album&limit=5`;

      const res = await fetchWithTimeout(url);
      if (!res.ok) return null;

      const data = await res.json();
      if (!data.results || data.results.length === 0) return null;

      // Find best match
      const match =
        data.results.find(
          (r) =>
            r.collectionName?.toLowerCase().includes(album.toLowerCase()) &&
            r.artistName?.toLowerCase().includes(artist.toLowerCase())
        ) || data.results[0];

      // Get artwork URL — replace 100x100 with 1000x1000 (capped per user request)
      let artworkUrl = match.artworkUrl100;
      if (!artworkUrl) return null;

      artworkUrl = artworkUrl.replace('100x100bb', '1000x1000bb');

      const imgRes = await fetchWithTimeout(artworkUrl);
      if (!imgRes.ok) return null;

      const buffer = Buffer.from(await imgRes.arrayBuffer());
      const mime = imgRes.headers.get('content-type') || 'image/jpeg';

      return { buffer, mime, source: 'iTunes' };
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      console.error(`[iTunes] Request timed out for "${artist} - ${album}"`);
    } else {
      console.error(`[iTunes] Error searching for "${artist} - ${album}":`, err.message);
    }
    return null;
  }
}

module.exports = { searchCoverArt };
