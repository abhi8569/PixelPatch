/**
 * Art Operations — Execute cover art operations based on folder analysis.
 *
 * For UNIFORM album folders:
 *   - Download cover art for the album
 *   - Embed into tracks missing art (or all if overwrite=true)
 *   - Save cover.jpg in folder if not present
 *
 * For MIXED folders:
 *   - Rename any folder cover art files to *.old_art
 *   - For each track: look up art by its specific album, embed individually
 *
 * RULES:
 *   - Never rename/move/delete audio files
 *   - Never create subfolders
 *   - Only modify embedded picture tags (no other metadata)
 */
const fs = require('fs');
const path = require('path');
const coverArtResolver = require('./coverArtResolver');
const embedder = require('./embedder');
const logger = require('./logger');

/**
 * Process a single analyzed folder.
 * @param {object} folder - analyzed folder from analyzer
 * @param {object} options - { overwrite: boolean }
 * @param {function} onProgress - progress callback
 * @returns {Promise<object>} operation report for this folder
 */
async function processFolder(folder, options = {}, onProgress) {
  const report = {
    path: folder.path,
    name: folder.name,
    classification: folder.classification,
    primaryAlbum: folder.primaryAlbum,
    primaryArtist: folder.primaryArtist,
    albums: folder.albums,
    operations: [],
    files: [],
    folderArtBefore: folder.coverArtFiles.map((f) => ({ ...f })),
    folderArtAfter: [],
  };

  const { overwrite = false, embedInFiles = true, saveFolderArt = true } = options;

  if (folder.classification === 'uniform') {
    await processUniformFolder(folder, report, overwrite, embedInFiles, saveFolderArt, onProgress);
  } else if (folder.classification === 'mixed') {
    await processMixedFolder(folder, report, overwrite, embedInFiles, saveFolderArt, onProgress);
  }

  // Record final state of cover art files in the folder
  report.folderArtAfter = getFolderArtFiles(folder.path);

  return report;
}

/**
 * Process a uniform album folder.
 */
async function processUniformFolder(folder, report, overwrite, embedInFiles, saveFolderArt, onProgress) {
  const artist = folder.primaryArtist;
  const album = folder.primaryAlbum;

  // Try to download cover art for this album
  let coverArt = null;

  if (artist && album) {
    if (onProgress) {
      onProgress({
        type: 'lookingUp',
        folder: folder.path,
        artist,
        album,
      });
    }

    coverArt = await coverArtResolver.resolve(artist, album);
    logger.info('ART', coverArt ? `Art found via ${coverArt.source}` : 'No art from services', { artist, album });
  }

  if (!coverArt) {
    // Try to extract from a track that already has embedded art
    for (const track of folder.audioFiles) {
      if (track.hasEmbeddedArt) {
        const extracted = embedder.readEmbeddedArt(track.path);
        if (extracted) {
          coverArt = {
            buffer: extracted.buffer,
            mime: extracted.mime,
            source: 'Extracted from existing track',
            width: 0,
            height: 0,
          };
          report.operations.push({
            type: 'extract',
            detail: `Extracted cover art from "${track.name}"`,
          });
          logger.info('ART', `Extracted art from existing track: ${track.name}`, { folder: folder.name });
          break;
        }
      }
    }
  }

  if (!coverArt) {
    report.operations.push({
      type: 'noArtFound',
      detail: `No cover art found for "${artist} - ${album}" from any source`,
    });
    logger.warn('ART', `No art found for "${artist} - ${album}"`, { folder: folder.name });
  } else {
    report.operations.push({
      type: 'artFound',
      detail: `Cover art found via ${coverArt.source} for "${artist} - ${album}"`,
      source: coverArt.source,
    });
  }

  // Save folder cover art (cover.jpg) if we have art and folder doesn't have one
  if (coverArt && saveFolderArt) {
    const existingFolderArt = folder.coverArtFiles.length > 0;
    if (!existingFolderArt) {
      const coverPath = path.join(folder.path, 'cover.jpg');
      try {
        fs.writeFileSync(coverPath, coverArt.buffer);
        report.operations.push({
          type: 'folderArtCreated',
          detail: `Created cover.jpg in folder`,
          path: coverPath,
          size: coverArt.buffer.length,
        });
        logger.info('ART', `Created cover.jpg (${(coverArt.buffer.length / 1024).toFixed(0)}KB)`, { folder: folder.name });
      } catch (err) {
        report.operations.push({
          type: 'error',
          detail: `Failed to create cover.jpg: ${err.message}`,
        });
      }
    }
  }

  // Embed into tracks
  if (embedInFiles) {
  for (let i = 0; i < folder.audioFiles.length; i++) {
    const track = folder.audioFiles[i];

    if (onProgress) {
      onProgress({
        type: 'embedding',
        folder: folder.path,
        file: track.name,
        current: i + 1,
        total: folder.audioFiles.length,
      });
    }

    const fileReport = {
      path: track.path,
      name: track.name,
      artist: track.artist,
      album: track.album,
      title: track.title,
      hadEmbeddedArt: track.hasEmbeddedArt,
      sizeBefore: track.size,
      sizeAfter: track.size,
      action: 'none',
      source: null,
      error: null,
    };

    if (coverArt) {
      const result = await embedder.embedCoverArt(
        track.path,
        coverArt.buffer,
        coverArt.mime,
        overwrite
      );

      fileReport.action = result.action;
      fileReport.sizeAfter = result.sizeAfter;
      fileReport.source = coverArt.source;
      if (result.error) fileReport.error = result.error;
      logger.info('EMBED', `${result.action}: ${track.name}`, { source: coverArt.source, sizeBefore: track.size, sizeAfter: result.sizeAfter });
    } else {
      fileReport.action = 'skipped';
      fileReport.source = 'no art available';
    }

    fileReport.hasEmbeddedArtAfter =
      fileReport.action === 'embedded' ||
      fileReport.action === 'replaced' ||
      (fileReport.hadEmbeddedArt && fileReport.action !== 'error');

    report.files.push(fileReport);
  }
  } // end embedInFiles
}

/**
 * Process a mixed/compilation folder.
 */
async function processMixedFolder(folder, report, overwrite, embedInFiles, saveFolderArt, onProgress) {
  // Step 1: Rename any folder-level cover art to .old_art
  for (const artFile of folder.coverArtFiles) {
    const newName = `${artFile.name}.old_art`;
    const newPath = path.join(folder.path, newName);
    try {
      fs.renameSync(artFile.path, newPath);
      report.operations.push({
        type: 'folderArtRenamed',
        detail: `Renamed "${artFile.name}" → "${newName}"`,
        originalPath: artFile.path,
        newPath,
      });
    } catch (err) {
      report.operations.push({
        type: 'error',
        detail: `Failed to rename "${artFile.name}": ${err.message}`,
      });
    }
  }

  // Step 2: For each track, look up art individually and embed
  if (embedInFiles) {
  for (let i = 0; i < folder.audioFiles.length; i++) {
    const track = folder.audioFiles[i];

    if (onProgress) {
      onProgress({
        type: 'embedding',
        folder: folder.path,
        file: track.name,
        current: i + 1,
        total: folder.audioFiles.length,
      });
    }

    const fileReport = {
      path: track.path,
      name: track.name,
      artist: track.artist,
      album: track.album,
      title: track.title,
      hadEmbeddedArt: track.hasEmbeddedArt,
      sizeBefore: track.size,
      sizeAfter: track.size,
      action: 'none',
      source: null,
      error: null,
    };

    // Skip if already has art and not overwriting
    if (track.hasEmbeddedArt && !overwrite) {
      fileReport.action = 'skipped';
      fileReport.source = 'already has embedded art';
      fileReport.hasEmbeddedArtAfter = true;
      report.files.push(fileReport);
      continue;
    }

    // Look up art for this specific track's album
    let coverArt = null;
    if (track.artist && track.album) {
      if (onProgress) {
        onProgress({
          type: 'lookingUp',
          folder: folder.path,
          artist: track.artist,
          album: track.album,
        });
      }
      coverArt = await coverArtResolver.resolve(track.artist, track.album);
    }

    if (coverArt) {
      const result = await embedder.embedCoverArt(
        track.path,
        coverArt.buffer,
        coverArt.mime,
        overwrite
      );

      fileReport.action = result.action;
      fileReport.sizeAfter = result.sizeAfter;
      fileReport.source = coverArt.source;
      if (result.error) fileReport.error = result.error;
    } else {
      fileReport.action = 'skipped';
      fileReport.source = 'no art available';
    }

    fileReport.hasEmbeddedArtAfter =
      fileReport.action === 'embedded' ||
      fileReport.action === 'replaced' ||
      (fileReport.hadEmbeddedArt && fileReport.action !== 'error');

    report.files.push(fileReport);
  }
  } // end embedInFiles
}

/**
 * Get current cover art files in a directory.
 */
function getFolderArtFiles(dirPath) {
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    const artFiles = [];
    const artNames = [
      'cover.jpg', 'cover.jpeg', 'cover.png',
      'folder.jpg', 'folder.jpeg', 'folder.png',
      'album.jpg', 'album.jpeg', 'album.png',
      'front.jpg', 'front.jpeg', 'front.png',
    ];

    for (const entry of entries) {
      if (entry.isFile() && artNames.includes(entry.name.toLowerCase())) {
        const fullPath = path.join(dirPath, entry.name);
        const stats = fs.statSync(fullPath);
        artFiles.push({ path: fullPath, name: entry.name, size: stats.size });
      }
    }
    return artFiles;
  } catch {
    return [];
  }
}

/**
 * Process all analyzed folders.
 * @param {object[]} analyzedFolders
 * @param {object} options - { overwrite: boolean }
 * @param {function} onProgress
 * @returns {Promise<object[]>} array of folder operation reports
 */
async function processAll(analyzedFolders, options = {}, onProgress) {
  const reports = [];
  for (let i = 0; i < analyzedFolders.length; i++) {
    const folder = analyzedFolders[i];

    if (onProgress) {
      onProgress({
        type: 'processingFolder',
        folder: folder.path,
        current: i + 1,
        total: analyzedFolders.length,
      });
    }

    logger.info('PROCESS', `Processing folder ${i + 1}/${analyzedFolders.length}: ${folder.name}`, { classification: folder.classification, tracks: folder.audioFiles.length });

    const report = await processFolder(folder, options, onProgress);
    reports.push(report);
  }
  return reports;
}

module.exports = { processFolder, processAll };
