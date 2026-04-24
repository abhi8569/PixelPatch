/**
 * Deezer API service.
 * Public API, no auth required.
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
 * Search Deezer for album artwork.
 * @param {string} artist
 * @param {string} album
 * @returns {Promise<{buffer: Buffer, mime: string, source: string}|null>}
 */
async function searchCoverArt(artist, album) {
  try {
    return await limiters.deezer.execute(async () => {
      const query = encodeURIComponent(`artist:"${artist}" album:"${album}"`);
      const url = `https://api.deezer.com/search/album?q=${query}&limit=5`;

      const res = await fetchWithTimeout(url);
      if (!res.ok) return null;

      const data = await res.json();
      if (!data.data || data.data.length === 0) return null;

      // Find best match
      const match =
        data.data.find(
          (r) =>
            r.title?.toLowerCase().includes(album.toLowerCase()) &&
            r.artist?.name?.toLowerCase().includes(artist.toLowerCase())
        ) || data.data[0];

      // cover_xl is 1000x1000
      const artworkUrl = match.cover_xl || match.cover_big || match.cover_medium;
      if (!artworkUrl) return null;

      const imgRes = await fetchWithTimeout(artworkUrl);
      if (!imgRes.ok) return null;

      const buffer = Buffer.from(await imgRes.arrayBuffer());
      const mime = imgRes.headers.get('content-type') || 'image/jpeg';

      return { buffer, mime, source: 'Deezer' };
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      console.error(`[Deezer] Request timed out for "${artist} - ${album}"`);
    } else {
      console.error(`[Deezer] Error searching for "${artist} - ${album}":`, err.message);
    }
    return null;
  }
}

module.exports = { searchCoverArt };
