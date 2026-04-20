/**
 * Album Analyzer — Determine if a folder is a uniform album or mixed compilation.
 */

/**
 * Analyze a scanned folder's tracks to classify it.
 *
 * @param {object} folderScan - result from scanner.scanDirectory
 * @returns {object} analysis result
 */
function analyzeFolder(folderScan) {
  const tracks = folderScan.audioFiles;

  if (tracks.length === 0) {
    return {
      ...folderScan,
      classification: 'empty',
      albums: [],
      primaryAlbum: null,
      primaryArtist: null,
      uniformity: 0,
      needsEmbeddedArt: 0,
      hasEmbeddedArt: 0,
      hasFolderArt: folderScan.coverArtFiles.length > 0,
    };
  }

  // Count album occurrences
  const albumCounts = {};
  const artistCounts = {};

  for (const track of tracks) {
    const album = (track.album || '').trim().toLowerCase();
    const artist = (track.artist || '').trim().toLowerCase();

    if (album) {
      albumCounts[album] = (albumCounts[album] || 0) + 1;
    }
    if (artist) {
      artistCounts[artist] = (artistCounts[artist] || 0) + 1;
    }
  }

  // Find the most common album
  const albumEntries = Object.entries(albumCounts).sort((a, b) => b[1] - a[1]);
  const artistEntries = Object.entries(artistCounts).sort((a, b) => b[1] - a[1]);

  const topAlbum = albumEntries.length > 0 ? albumEntries[0] : null;
  const topArtist = artistEntries.length > 0 ? artistEntries[0] : null;

  // Uniformity = percentage of tracks sharing the most common album
  const uniformity = topAlbum ? topAlbum[1] / tracks.length : 0;

  // Classify: ≥80% same album = "uniform", else "mixed"
  const classification = uniformity >= 0.8 ? 'uniform' : 'mixed';

  // Get original-case versions of album/artist names
  let primaryAlbum = null;
  let primaryArtist = null;
  if (topAlbum) {
    const matchTrack = tracks.find(
      (t) => (t.album || '').trim().toLowerCase() === topAlbum[0]
    );
    primaryAlbum = matchTrack?.album || topAlbum[0];
  }
  if (topArtist) {
    const matchTrack = tracks.find(
      (t) => (t.artist || '').trim().toLowerCase() === topArtist[0]
    );
    primaryArtist = matchTrack?.artist || topArtist[0];
  }

  // Unique albums list (original case)
  const uniqueAlbums = [];
  const seen = new Set();
  for (const track of tracks) {
    const key = (track.album || '').trim().toLowerCase();
    if (key && !seen.has(key)) {
      seen.add(key);
      uniqueAlbums.push({
        name: track.album,
        artist: track.artist,
        count: albumCounts[key],
      });
    }
  }

  const needsEmbeddedArt = tracks.filter((t) => !t.hasEmbeddedArt).length;
  const hasEmbeddedArt = tracks.filter((t) => t.hasEmbeddedArt).length;

  return {
    ...folderScan,
    classification,
    albums: uniqueAlbums,
    primaryAlbum,
    primaryArtist,
    uniformity: Math.round(uniformity * 100),
    needsEmbeddedArt,
    hasEmbeddedArt,
    hasFolderArt: folderScan.coverArtFiles.length > 0,
    totalTracks: tracks.length,
  };
}

/**
 * Analyze all scanned folders.
 * @param {object[]} scanResults - array from scanner.scanAll
 * @returns {object[]} analyzed folders
 */
function analyzeAll(scanResults) {
  return scanResults.map(analyzeFolder);
}

module.exports = { analyzeFolder, analyzeAll };
