/**
 * Cover Art Resolver — Cascading fallback across multiple services.
 * Tries services in priority order, caches results in memory.
 * Also provides multi-result search for manual selection.
 */
const sharp = require('sharp');
const musicbrainz = require('./musicbrainz');
const itunes = require('./itunes');
const deezer = require('./deezer');

// In-memory cache: key = "artist|||album" → { buffer, mime, source, width, height }
const cache = new Map();

const services = [
  { name: 'MusicBrainz/CAA', search: musicbrainz.searchCoverArt },
  { name: 'Deezer', search: deezer.searchCoverArt },
  { name: 'iTunes', search: itunes.searchCoverArt },
];

/**
 * Clean album name by removing common junk suffixes like "- Hififlac.com"
 */
function cleanAlbumName(album) {
  if (!album) return album;
  // Remove common ripping site suffixes
  let cleaned = album
    .replace(/\s*[-–—]\s*(hififlac|hifi\s*flac|flacworld|saavn|songs\.pk|songspk|downloadming|pagalworld)\.(com|net|org|in)/gi, '')
    .replace(/\s*\(?(hififlac|flacworld)\)?\.?(com|net)?/gi, '')
    .trim();
  // Remove trailing dash or hyphen
  cleaned = cleaned.replace(/\s*[-–—]\s*$/, '').trim();
  return cleaned || album;
}

/**
 * Normalize and resize an image buffer to max 1000x1000 JPEG.
 */
async function normalizeImage(buffer) {
  try {
    const img = sharp(buffer);
    const metadata = await img.metadata();

    let pipeline = img;
    // Resize if larger than 1000x1000
    if (metadata.width > 1000 || metadata.height > 1000) {
      pipeline = pipeline.resize(1000, 1000, { fit: 'inside', withoutEnlargement: true });
    }

    const output = await pipeline.jpeg({ quality: 92 }).toBuffer();
    const outMeta = await sharp(output).metadata();

    return {
      buffer: output,
      mime: 'image/jpeg',
      width: outMeta.width,
      height: outMeta.height,
    };
  } catch (err) {
    console.error('[CoverArtResolver] Image normalization failed:', err.message);
    return { buffer, mime: 'image/jpeg', width: 0, height: 0 };
  }
}

/**
 * Resolve cover art for a given artist + album.
 * Tries all services in order, returns first successful result.
 */
async function resolve(artist, album) {
  if (!artist || !album) return null;

  const cleanedAlbum = cleanAlbumName(album);
  const cacheKey = `${artist.toLowerCase().trim()}|||${cleanedAlbum.toLowerCase().trim()}`;
  if (cache.has(cacheKey)) {
    return cache.get(cacheKey);
  }

  for (const service of services) {
    try {
      console.log(`[CoverArtResolver] Trying ${service.name} for "${artist} - ${cleanedAlbum}"...`);
      const result = await service.search(artist, cleanedAlbum);

      if (result && result.buffer && result.buffer.length > 0) {
        const normalized = await normalizeImage(result.buffer);
        const final = {
          ...normalized,
          source: result.source || service.name,
        };

        cache.set(cacheKey, final);
        console.log(`[CoverArtResolver] ✓ Found via ${final.source} (${final.width}x${final.height})`);
        return final;
      }
    } catch (err) {
      console.error(`[CoverArtResolver] ${service.name} failed:`, err.message);
    }
  }

  console.log(`[CoverArtResolver] ✗ No art found for "${artist} - ${cleanedAlbum}"`);
  cache.set(cacheKey, null);
  return null;
}

/**
 * Search all services and return all results (for manual selection).
 * Returns an array of { source, buffer (base64), mime, width, height }.
 */
async function searchAll(artist, album) {
  if (!artist && !album) return [];

  const cleanedAlbum = cleanAlbumName(album || '');
  const results = [];

  for (const service of services) {
    try {
      const result = await service.search(artist || '', cleanedAlbum);
      if (result && result.buffer && result.buffer.length > 0) {
        const normalized = await normalizeImage(result.buffer);
        results.push({
          source: result.source || service.name,
          base64: normalized.buffer.toString('base64'),
          mime: normalized.mime,
          width: normalized.width,
          height: normalized.height,
          size: normalized.buffer.length,
        });
      }
    } catch (err) {
      console.error(`[CoverArtResolver] ${service.name} search failed:`, err.message);
    }
  }

  return results;
}

/**
 * Normalize a user-uploaded image buffer to max 1000x1000 JPEG.
 */
async function normalizeUpload(buffer) {
  return normalizeImage(buffer);
}

function clearCache() {
  cache.clear();
}

function getCacheSize() {
  return cache.size;
}

module.exports = { resolve, searchAll, normalizeUpload, clearCache, getCacheSize, cleanAlbumName };
