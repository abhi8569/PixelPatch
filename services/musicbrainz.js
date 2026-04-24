/**
 * MusicBrainz + Cover Art Archive service.
 * 1. Search MusicBrainz for release MBID by artist + album
 * 2. Fetch cover art from Cover Art Archive using the MBID
 */
const { limiters } = require('./rateLimiter');

const USER_AGENT = 'CoverArtManager/1.0.0 (https://github.com/coverart-manager)';
const FETCH_TIMEOUT = 15000; // 15 seconds

/**
 * Fetch with a timeout to prevent hanging.
 */
async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Search for album art via MusicBrainz → Cover Art Archive.
 * @param {string} artist
 * @param {string} album
 * @returns {Promise<{buffer: Buffer, mime: string, source: string, width: number, height: number}|null>}
 */
async function searchCoverArt(artist, album) {
  try {
    // Step 1: Search MusicBrainz for the release
    const mbid = await limiters.musicbrainz.execute(async () => {
      const query = encodeURIComponent(`release:"${album}" AND artist:"${artist}"`);
      const url = `https://musicbrainz.org/ws/2/release/?query=${query}&fmt=json&limit=5`;

      const res = await fetchWithTimeout(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      });

      if (!res.ok) return null;
      const data = await res.json();

      if (!data.releases || data.releases.length === 0) return null;

      // Prefer exact match, then best score
      const exact = data.releases.find(
        (r) =>
          r.title.toLowerCase() === album.toLowerCase() &&
          r['artist-credit']?.some(
            (ac) => ac.artist?.name?.toLowerCase() === artist.toLowerCase()
          )
      );
      return exact ? exact.id : data.releases[0].id;
    });

    if (!mbid) return null;

    // Step 2: Fetch cover art from Cover Art Archive
    const artResult = await limiters.musicbrainz.execute(async () => {
      const url = `https://coverartarchive.org/release/${mbid}`;
      const res = await fetchWithTimeout(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      });

      if (!res.ok) return null;
      const data = await res.json();

      if (!data.images || data.images.length === 0) return null;

      // Prefer front cover
      const front =
        data.images.find((img) => img.front === true) || data.images[0];
      const imageUrl = front.thumbnails?.['1200'] || front.thumbnails?.large || front.image;

      if (!imageUrl) return null;

      const imgRes = await fetchWithTimeout(imageUrl, {
        headers: { 'User-Agent': USER_AGENT },
      });
      if (!imgRes.ok) return null;

      const buffer = Buffer.from(await imgRes.arrayBuffer());
      const contentType = imgRes.headers.get('content-type') || 'image/jpeg';

      return { buffer, mime: contentType, source: 'MusicBrainz/CAA' };
    });

    return artResult;
  } catch (err) {
    if (err.name === 'AbortError') {
      console.error(`[MusicBrainz] Request timed out for "${artist} - ${album}"`);
    } else {
      console.error(`[MusicBrainz] Error searching for "${artist} - ${album}":`, err.message);
    }
    return null;
  }
}

module.exports = { searchCoverArt };
