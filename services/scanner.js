/**
 * Folder Scanner — Recursively walk a directory and extract metadata.
 * Only reads metadata; never modifies files.
 */
const fs = require('fs');
const path = require('path');
const mm = require('music-metadata');

const AUDIO_EXTENSIONS = new Set([
  '.mp3', '.flac', '.m4a', '.ogg', '.opus', '.wma', '.aac',
]);

const COVER_ART_FILENAMES = new Set([
  'cover.jpg', 'cover.jpeg', 'cover.png',
  'folder.jpg', 'folder.jpeg', 'folder.png',
  'album.jpg', 'album.jpeg', 'album.png',
  'front.jpg', 'front.jpeg', 'front.png',
  'albumart.jpg', 'albumart.jpeg', 'albumart.png',
]);

/**
 * Check if a filename is a known cover art file.
 */
function isCoverArtFile(filename) {
  return COVER_ART_FILENAMES.has(filename.toLowerCase());
}

/**
 * Recursively get all subdirectories (including root).
 */
function getDirectories(rootPath) {
  const dirs = [rootPath];
  function walk(dir) {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          const fullPath = path.join(dir, entry.name);
          dirs.push(fullPath);
          walk(fullPath);
        }
      }
    } catch (err) {
      console.error(`[Scanner] Cannot read directory: ${dir}`, err.message);
    }
  }
  walk(rootPath);
  return dirs;
}

/**
 * Scan a single directory (non-recursive) for audio files and cover art files.
 * @param {string} dirPath
 * @param {function} onProgress - optional progress callback
 * @returns {Promise<object>} folder scan result
 */
async function scanDirectory(dirPath, onProgress) {
  const result = {
    path: dirPath,
    name: path.basename(dirPath),
    audioFiles: [],
    coverArtFiles: [],
    errors: [],
  };

  let entries;
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch (err) {
    result.errors.push(`Cannot read directory: ${err.message}`);
    return result;
  }

  // Identify cover art image files in the folder
  for (const entry of entries) {
    if (entry.isFile() && isCoverArtFile(entry.name)) {
      const fullPath = path.join(dirPath, entry.name);
      const stats = fs.statSync(fullPath);
      result.coverArtFiles.push({
        path: fullPath,
        name: entry.name,
        size: stats.size,
      });
    }
  }

  // Scan audio files
  const audioEntries = entries.filter(
    (e) => e.isFile() && AUDIO_EXTENSIONS.has(path.extname(e.name).toLowerCase())
  );

  for (let i = 0; i < audioEntries.length; i++) {
    const entry = audioEntries[i];
    const fullPath = path.join(dirPath, entry.name);

    try {
      const stats = fs.statSync(fullPath);
      const metadata = await mm.parseFile(fullPath, { skipCovers: false });

      const pictures = metadata.common.picture || [];
      const embeddedArt = pictures.length > 0
        ? {
            format: pictures[0].format,
            size: pictures[0].data?.length || 0,
            description: pictures[0].description || '',
          }
        : null;

      result.audioFiles.push({
        path: fullPath,
        name: entry.name,
        extension: path.extname(entry.name).toLowerCase(),
        size: stats.size,
        artist: metadata.common.artist || metadata.common.albumartist || '',
        album: metadata.common.album || '',
        title: metadata.common.title || entry.name,
        trackNumber: metadata.common.track?.no || null,
        year: metadata.common.year || null,
        hasEmbeddedArt: pictures.length > 0,
        embeddedArt,
      });

      if (onProgress) {
        onProgress({
          type: 'scan',
          folder: dirPath,
          file: entry.name,
          current: i + 1,
          total: audioEntries.length,
        });
      }
    } catch (err) {
      result.errors.push(`Error reading ${entry.name}: ${err.message}`);
      result.audioFiles.push({
        path: fullPath,
        name: entry.name,
        extension: path.extname(entry.name).toLowerCase(),
        size: 0,
        artist: '',
        album: '',
        title: entry.name,
        trackNumber: null,
        year: null,
        hasEmbeddedArt: false,
        embeddedArt: null,
        error: err.message,
      });
    }
  }

  return result;
}

/**
 * Full scan: recursively scan a root path.
 * @param {string} rootPath
 * @param {function} onProgress
 * @returns {Promise<object[]>} array of folder scan results
 */
async function scanAll(rootPath, onProgress) {
  // Validate path exists
  if (!fs.existsSync(rootPath)) {
    throw new Error(`Path does not exist: ${rootPath}`);
  }

  const stat = fs.statSync(rootPath);
  if (!stat.isDirectory()) {
    throw new Error(`Path is not a directory: ${rootPath}`);
  }

  const dirs = getDirectories(rootPath);
  const results = [];

  for (let i = 0; i < dirs.length; i++) {
    const dir = dirs[i];
    if (onProgress) {
      onProgress({
        type: 'scanFolder',
        folder: dir,
        current: i + 1,
        total: dirs.length,
      });
    }

    const folderResult = await scanDirectory(dir, onProgress);

    // Only include folders that have audio files
    if (folderResult.audioFiles.length > 0) {
      results.push(folderResult);
    }
  }

  return results;
}

module.exports = { scanAll, scanDirectory, getDirectories, AUDIO_EXTENSIONS, COVER_ART_FILENAMES };
