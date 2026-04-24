/**
 * API Routes for CoverArt Manager.
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const scanner = require('../services/scanner');
const analyzer = require('../services/analyzer');
const artOperations = require('../services/artOperations');
const reporter = require('../services/reporter');
const coverArtResolver = require('../services/coverArtResolver');
const logger = require('../services/logger');

const router = express.Router();

// --- Persistence ---
const DATA_DIR = path.join(__dirname, '..', 'data');
const REPORTS_DIR = path.join(DATA_DIR, 'reports');

// Ensure data directories exist
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(REPORTS_DIR)) fs.mkdirSync(REPORTS_DIR, { recursive: true });

function saveReport(opId, report) {
  try {
    const filePath = path.join(REPORTS_DIR, `${opId}.json`);
    fs.writeFileSync(filePath, JSON.stringify(report, null, 2));
  } catch (err) {
    console.error('[Persistence] Failed to save report:', err.message);
  }
}

function loadReport(opId) {
  try {
    const filePath = path.join(REPORTS_DIR, `${opId}.json`);
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    }
  } catch (err) {
    console.error('[Persistence] Failed to load report:', err.message);
  }
  return null;
}

function listSavedReports() {
  try {
    const files = fs.readdirSync(REPORTS_DIR).filter(f => f.endsWith('.json'));
    return files.map(f => {
      const opId = f.replace('.json', '');
      const stat = fs.statSync(path.join(REPORTS_DIR, f));
      let summary = null;
      try {
        const data = JSON.parse(fs.readFileSync(path.join(REPORTS_DIR, f), 'utf-8'));
        summary = {
          id: opId,
          date: stat.mtime.toISOString(),
          dryRun: data.dryRun || false,
          totalFolders: data.summary?.totalFolders || 0,
          totalTracks: data.summary?.totalTracks || 0,
          duration: data.durationFormatted || '',
        };
      } catch {
        summary = { id: opId, date: stat.mtime.toISOString() };
      }
      return summary;
    }).sort((a, b) => new Date(b.date) - new Date(a.date));
  } catch {
    return [];
  }
}

// In-memory state for active operations
const operations = {};

/**
 * POST /api/scan
 * Scan a folder path and return analysis.
 */
router.post('/scan', async (req, res) => {
  const { path: folderPath } = req.body;

  if (!folderPath) {
    return res.status(400).json({ error: 'Folder path is required' });
  }

  logger.operation('SCAN', { path: folderPath });

  try {
    const scanResults = await scanner.scanAll(folderPath, null);
    const analysis = analyzer.analyzeAll(scanResults);

    // Summary stats
    const summary = {
      totalFolders: analysis.length,
      uniformFolders: analysis.filter((f) => f.classification === 'uniform').length,
      mixedFolders: analysis.filter((f) => f.classification === 'mixed').length,
      totalTracks: analysis.reduce((sum, f) => sum + f.audioFiles.length, 0),
      tracksWithArt: analysis.reduce((sum, f) => sum + f.hasEmbeddedArt, 0),
      tracksWithoutArt: analysis.reduce((sum, f) => sum + f.needsEmbeddedArt, 0),
      foldersWithArt: analysis.filter((f) => f.hasFolderArt).length,
    };

    logger.operationEnd('SCAN', summary);

    // Simplify for API response (don't send raw audio buffers)
    const folders = analysis.map((f) => ({
      path: f.path,
      name: f.name,
      classification: f.classification,
      primaryAlbum: f.primaryAlbum,
      primaryArtist: f.primaryArtist,
      uniformity: f.uniformity,
      albums: f.albums,
      totalTracks: f.audioFiles.length,
      hasEmbeddedArt: f.hasEmbeddedArt,
      needsEmbeddedArt: f.needsEmbeddedArt,
      hasFolderArt: f.hasFolderArt,
      coverArtFiles: f.coverArtFiles.map((c) => ({ name: c.name, size: c.size })),
      tracks: f.audioFiles.map((t) => ({
        name: t.name,
        artist: t.artist,
        album: t.album,
        title: t.title,
        hasEmbeddedArt: t.hasEmbeddedArt,
        size: t.size,
        embeddedArt: t.embeddedArt,
      })),
      errors: f.errors,
    }));

    res.json({ success: true, summary, folders });
  } catch (err) {
    logger.error('SCAN', 'Scan failed', { path: folderPath, error: err.message });
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/process
 * Start processing cover art operations.
 * Returns an operation ID for tracking progress.
 */
router.post('/process', async (req, res) => {
  const { path: folderPath, paths: folderPaths, overwrite = false, dryRun = false } = req.body;

  // Support both single path and array of paths
  const allPaths = folderPaths && folderPaths.length > 0
    ? folderPaths.filter(p => p && p.trim())
    : (folderPath ? [folderPath] : []);

  if (!allPaths.length) {
    return res.status(400).json({ error: 'At least one folder path is required' });
  }

  const opId = uuidv4();

  operations[opId] = {
    id: opId,
    status: 'running',
    startTime: Date.now(),
    progress: {
      phase: 'scanning',
      currentFolder: '',
      currentFile: '',
      foldersProcessed: 0,
      totalFolders: 0,
      filesProcessed: 0,
      totalFiles: 0,
      percentage: 0,
    },
    report: null,
    error: null,
    cancelled: false,
  };

  logger.operation('PROCESS', { id: opId, paths: allPaths, overwrite, dryRun });

  // Respond immediately with operation ID
  res.json({ success: true, operationId: opId });

  // Run processing in background
  (async () => {
    try {
      const op = operations[opId];

      // Phase 1: Scan all paths
      op.progress.phase = 'scanning';
      let allScanResults = [];

      for (let pi = 0; pi < allPaths.length; pi++) {
        if (op.cancelled) throw new Error('Operation cancelled');
        logger.info('PROCESS', `Scanning path ${pi + 1}/${allPaths.length}: ${allPaths[pi]}`);

        const scanResults = await scanner.scanAll(allPaths[pi], (p) => {
          if (op.cancelled) throw new Error('Operation cancelled');
          if (p.type === 'scanFolder') {
            op.progress.currentFolder = p.folder;
            op.progress.foldersProcessed = allScanResults.length + p.current;
            op.progress.totalFolders = allScanResults.length + p.total;
          }
        });
        allScanResults = allScanResults.concat(scanResults);
      }

      if (op.cancelled) throw new Error('Operation cancelled');

      // Phase 2: Analyze
      op.progress.phase = 'analyzing';
      const analysis = analyzer.analyzeAll(allScanResults);

      // Calculate total files
      const totalFiles = analysis.reduce((sum, f) => sum + f.audioFiles.length, 0);
      op.progress.totalFolders = analysis.length;
      op.progress.totalFiles = totalFiles;

      if (op.cancelled) throw new Error('Operation cancelled');

      if (dryRun) {
        // Dry run: generate report without modifying anything
        op.progress.phase = 'report';
        const dryReport = {
          dryRun: true,
          generatedAt: new Date().toISOString(),
          summary: {
            totalFolders: analysis.length,
            uniformFolders: analysis.filter((f) => f.classification === 'uniform').length,
            mixedFolders: analysis.filter((f) => f.classification === 'mixed').length,
            totalTracks: totalFiles,
            tracksWithArt: analysis.reduce((sum, f) => sum + f.hasEmbeddedArt, 0),
            tracksWithoutArt: analysis.reduce((sum, f) => sum + f.needsEmbeddedArt, 0),
          },
          folders: analysis.map((f) => ({
            path: f.path,
            name: f.name,
            classification: f.classification,
            primaryAlbum: f.primaryAlbum,
            primaryArtist: f.primaryArtist,
            totalTracks: f.audioFiles.length,
            needsEmbeddedArt: f.needsEmbeddedArt,
            albums: f.albums,
          })),
        };
        op.report = dryReport;
        op.status = 'completed';
        return;
      }

      // Phase 3: Process
      op.progress.phase = 'processing';
      let filesProcessed = 0;

      const folderReports = await artOperations.processAll(
        analysis,
        { overwrite },
        (p) => {
          if (op.cancelled) throw new Error('Operation cancelled');

          if (p.type === 'processingFolder') {
            op.progress.currentFolder = p.folder;
            op.progress.foldersProcessed = p.current;
          }

          if (p.type === 'embedding') {
            op.progress.currentFile = p.file;
            filesProcessed++;
            op.progress.filesProcessed = filesProcessed;
            op.progress.percentage = Math.round(
              (filesProcessed / op.progress.totalFiles) * 100
            );
          }

          if (p.type === 'lookingUp') {
            op.progress.currentFile = `Looking up: ${p.artist} - ${p.album}`;
          }
        }
      );

      // Phase 4: Report
      op.progress.phase = 'report';
      op.report = reporter.generateReport(folderReports, op.startTime);
      op.status = 'completed';
      op.progress.percentage = 100;
      // Persist report to disk
      saveReport(opId, op.report);
      logger.operationEnd('PROCESS', {
        id: opId,
        folders: op.report.summary?.totalFolders,
        tracks: op.report.summary?.totalTracks,
        embedded: op.report.summary?.tracksEmbedded,
        errors: op.report.summary?.tracksErrored,
        duration: op.report.durationFormatted,
      });
    } catch (err) {
      const op = operations[opId];
      if (err.message === 'Operation cancelled') {
        op.status = 'cancelled';
        logger.warn('PROCESS', 'Operation cancelled', { id: opId });
      } else {
        op.status = 'error';
        op.error = err.message;
        logger.error('PROCESS', `Operation failed: ${err.message}`, { id: opId });
      }
    }
  })();
});

/**
 * GET /api/status/:id
 * Get the status of an operation.
 */
router.get('/status/:id', (req, res) => {
  const op = operations[req.params.id];
  if (!op) {
    return res.status(404).json({ error: 'Operation not found' });
  }

  res.json({
    id: op.id,
    status: op.status,
    progress: op.progress,
    error: op.error,
    hasReport: op.report !== null,
  });
});

/**
 * GET /api/report/:id
 * Get the full report for a completed operation.
 */
router.get('/report/:id', (req, res) => {
  const op = operations[req.params.id];
  if (op && op.report) {
    return res.json(op.report);
  }
  // Fall back to disk
  const saved = loadReport(req.params.id);
  if (saved) return res.json(saved);
  res.status(404).json({ error: 'Report not found' });
});

/**
 * GET /api/report/:id/csv
 * Download report as CSV.
 */
router.get('/report/:id/csv', (req, res) => {
  const op = operations[req.params.id];
  const report = op?.report || loadReport(req.params.id);
  if (!report) {
    return res.status(404).json({ error: 'Report not found' });
  }

  const csv = reporter.reportToCSV(report);
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="coverart-report.csv"');
  res.send(csv);
});

/**
 * POST /api/cancel/:id
 * Cancel an in-progress operation.
 */
router.post('/cancel/:id', (req, res) => {
  const op = operations[req.params.id];
  if (!op) {
    return res.status(404).json({ error: 'Operation not found' });
  }

  op.cancelled = true;
  res.json({ success: true, message: 'Cancellation requested' });
});

/**
 * GET /api/history
 * List all saved reports.
 */
router.get('/history', (req, res) => {
  const reports = listSavedReports();
  res.json({ success: true, reports });
});

// ==========================================
// Remove Art Feature
// ==========================================

/**
 * POST /api/remove-art
 * Remove all embedded art from tracks in a folder, and rename external art files.
 * Body: { path, removeEmbedded: true, removeExternal: true, recursive: true }
 */
router.post('/remove-art', async (req, res) => {
  const {
    path: folderPath,
    removeEmbedded = true,
    removeExternal = true,
    recursive = true,
  } = req.body;

  if (!folderPath) {
    return res.status(400).json({ error: 'Folder path is required' });
  }

  logger.operation('REMOVE-ART', { path: folderPath, removeEmbedded, removeExternal });

  try {
    const fs = require('fs');
    const path = require('path');
    const embedder = require('../services/embedder');

    // Scan the folder
    const scanResults = await scanner.scanAll(folderPath, null);
    const report = {
      foldersProcessed: 0,
      filesProcessed: 0,
      embeddedRemoved: 0,
      externalRenamed: 0,
      errors: [],
      files: [],
      totalSizeBefore: 0,
      totalSizeAfter: 0,
    };

    for (const folder of scanResults) {
      report.foldersProcessed++;
      logger.info('REMOVE-ART', `Processing folder: ${folder.name}`, { tracks: folder.audioFiles.length });

      // Remove external cover art files (rename to .old_art)
      if (removeExternal) {
        for (const artFile of folder.coverArtFiles) {
          try {
            const newName = `${artFile.name}.old_art`;
            const newPath = path.join(folder.path, newName);
            fs.renameSync(artFile.path, newPath);
            report.externalRenamed++;
            logger.info('REMOVE-ART', `Renamed: ${artFile.name} → ${newName}`);
          } catch (err) {
            report.errors.push(`Failed to rename ${artFile.name}: ${err.message}`);
            logger.error('REMOVE-ART', `Rename failed: ${artFile.name}`, { error: err.message });
          }
        }
      }

      // Remove embedded art from each track
      if (removeEmbedded) {
        for (const track of folder.audioFiles) {
          report.filesProcessed++;
          const result = embedder.removeEmbeddedArt(track.path);

          report.totalSizeBefore += result.sizeBefore;
          report.totalSizeAfter += result.sizeAfter;

          report.files.push({
            path: track.path,
            name: track.name,
            artist: track.artist,
            album: track.album,
            action: result.action,
            sizeBefore: result.sizeBefore,
            sizeAfter: result.sizeAfter,
            error: result.error || null,
          });

          if (result.action === 'removed') {
            report.embeddedRemoved++;
            logger.info('REMOVE-ART', `Stripped art: ${track.name}`, { saved: result.sizeBefore - result.sizeAfter });
          }
          if (result.error) {
            report.errors.push(`${track.name}: ${result.error}`);
            logger.error('REMOVE-ART', `Failed: ${track.name}`, { error: result.error });
          }
        }
      }
    }

    report.totalSizeDelta = report.totalSizeAfter - report.totalSizeBefore;
    logger.operationEnd('REMOVE-ART', {
      folders: report.foldersProcessed,
      files: report.filesProcessed,
      embedded: report.embeddedRemoved,
      external: report.externalRenamed,
      sizeDelta: report.totalSizeDelta,
      errors: report.errors.length,
    });
    res.json({ success: true, report });
  } catch (err) {
    logger.error('REMOVE-ART', 'Operation failed', { error: err.message });
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// Manual Art Feature
// ==========================================

/**
 * POST /api/search-art
 * Search all services for cover art. Returns base64 thumbnails for selection.
 * Body: { artist, album }
 */
router.post('/search-art', async (req, res) => {
  const { artist, album } = req.body;

  if (!artist && !album) {
    return res.status(400).json({ error: 'Artist or album is required' });
  }

  logger.info('SEARCH-ART', `Searching: ${artist} — ${album}`);

  try {
    const results = await coverArtResolver.searchAll(artist || '', album || '');
    logger.info('SEARCH-ART', `Found ${results.length} result(s)`, { artist, album });
    res.json({ success: true, results });
  } catch (err) {
    logger.error('SEARCH-ART', 'Search failed', { artist, album, error: err.message });
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/apply-art
 * Apply an image (uploaded base64 or from search) to tracks in a folder.
 * Body: {
 *   path: folder path,
 *   imageBase64: base64-encoded image data,
 *   embedInTracks: true,     // embed in audio files
 *   saveAsFolderArt: true,   // save as cover.jpg in folder
 *   overwrite: false,        // overwrite existing embedded art
 *   selectedFiles: []        // optional: array of filenames to apply to (empty = all)
 * }
 */
router.post('/apply-art', async (req, res) => {
  const {
    path: folderPath,
    imageBase64,
    embedInTracks = true,
    saveAsFolderArt = false,
    overwrite = false,
    selectedFiles = [],
  } = req.body;

  if (!folderPath || !imageBase64) {
    return res.status(400).json({ error: 'Folder path and image data are required' });
  }

  logger.operation('APPLY-ART', { path: folderPath, embedInTracks, saveAsFolderArt, overwrite, selectedCount: selectedFiles.length });

  try {
    const fs = require('fs');
    const path = require('path');
    const embedder = require('../services/embedder');

    // Normalize the uploaded/selected image
    const rawBuffer = Buffer.from(imageBase64, 'base64');
    const normalized = await coverArtResolver.normalizeUpload(rawBuffer);

    const report = {
      filesProcessed: 0,
      embedded: 0,
      replaced: 0,
      skipped: 0,
      errors: [],
      files: [],
      folderArtSaved: false,
      totalSizeBefore: 0,
      totalSizeAfter: 0,
    };

    // Scan the folder (non-recursive, just this folder)
    const folderScan = await scanner.scanDirectory(folderPath, null);

    // Save as folder cover art
    if (saveAsFolderArt) {
      const coverPath = path.join(folderPath, 'cover.jpg');
      try {
        fs.writeFileSync(coverPath, normalized.buffer);
        report.folderArtSaved = true;
      } catch (err) {
        report.errors.push(`Failed to save cover.jpg: ${err.message}`);
      }
    }

    // Embed in tracks
    if (embedInTracks) {
      const tracksToProcess = selectedFiles.length > 0
        ? folderScan.audioFiles.filter((t) => selectedFiles.includes(t.name))
        : folderScan.audioFiles;

      for (const track of tracksToProcess) {
        report.filesProcessed++;
        const result = await embedder.embedCoverArt(
          track.path,
          normalized.buffer,
          normalized.mime,
          overwrite
        );

        report.totalSizeBefore += result.sizeBefore;
        report.totalSizeAfter += result.sizeAfter;

        report.files.push({
          path: track.path,
          name: track.name,
          action: result.action,
          sizeBefore: result.sizeBefore,
          sizeAfter: result.sizeAfter,
          error: result.error || null,
        });

        if (result.action === 'embedded') report.embedded++;
        else if (result.action === 'replaced') report.replaced++;
        else if (result.action === 'skipped') report.skipped++;
        if (result.error) report.errors.push(`${track.name}: ${result.error}`);
      }
    }

    report.totalSizeDelta = report.totalSizeAfter - report.totalSizeBefore;
    logger.operationEnd('APPLY-ART', {
      path: folderPath,
      files: report.filesProcessed,
      embedded: report.embedded,
      replaced: report.replaced,
      skipped: report.skipped,
      folderArt: report.folderArtSaved,
      errors: report.errors.length,
    });
    res.json({ success: true, report });
  } catch (err) {
    logger.error('APPLY-ART', 'Operation failed', { error: err.message });
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/scan-folder
 * Scan a single folder (non-recursive) to list tracks for manual art application.
 * Body: { path }
 */
router.post('/scan-folder', async (req, res) => {
  const { path: folderPath } = req.body;

  if (!folderPath) {
    return res.status(400).json({ error: 'Folder path is required' });
  }

  try {
    const result = await scanner.scanDirectory(folderPath, null);
    res.json({
      success: true,
      folder: {
        path: result.path,
        name: result.name,
        coverArtFiles: result.coverArtFiles.map((c) => ({ name: c.name, size: c.size })),
        tracks: result.audioFiles.map((t) => ({
          name: t.name,
          artist: t.artist,
          album: t.album,
          title: t.title,
          hasEmbeddedArt: t.hasEmbeddedArt,
          size: t.size,
          embeddedArt: t.embeddedArt,
        })),
        errors: result.errors,
      },
    });
  } catch (err) {
    logger.error('SCAN-FOLDER', 'Scan folder failed', { error: err.message });
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/browse
 * Browse a folder and return a tree structure with audio files for selection.
 * Body: { path, depth (optional, default 1) }
 * Returns children of the given path (folders + audio files).
 */
router.post('/browse', async (req, res) => {
  const { path: folderPath, depth = 1 } = req.body;

  if (!folderPath) {
    return res.status(400).json({ error: 'Folder path is required' });
  }

  try {
    const fs = require('fs');
    const path = require('path');
    const mm = require('music-metadata');

    if (!fs.existsSync(folderPath)) {
      return res.status(400).json({ error: 'Path does not exist' });
    }

    const stat = fs.statSync(folderPath);
    if (!stat.isDirectory()) {
      return res.status(400).json({ error: 'Path is not a directory' });
    }

    const audioExts = new Set(['.mp3', '.flac', '.m4a', '.ogg', '.opus', '.wma', '.aac']);
    const artNames = new Set([
      'cover.jpg', 'cover.jpeg', 'cover.png', 'folder.jpg', 'folder.jpeg',
      'folder.png', 'album.jpg', 'album.jpeg', 'album.png', 'front.jpg',
      'front.jpeg', 'front.png',
    ]);

    const entries = fs.readdirSync(folderPath, { withFileTypes: true });
    const children = [];

    // Folders first
    const folders = entries.filter(e => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of folders) {
      const fullPath = path.join(folderPath, entry.name);
      // Count audio files inside
      let audioCount = 0;
      try {
        const subEntries = fs.readdirSync(fullPath, { withFileTypes: true });
        audioCount = subEntries.filter(e => e.isFile() && audioExts.has(path.extname(e.name).toLowerCase())).length;
      } catch {}

      children.push({
        type: 'folder',
        name: entry.name,
        path: fullPath,
        audioCount,
      });
    }

    // Audio files
    const audioFiles = entries
      .filter(e => e.isFile() && audioExts.has(path.extname(e.name).toLowerCase()))
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of audioFiles) {
      const fullPath = path.join(folderPath, entry.name);
      let artist = '', album = '', title = entry.name, hasEmbeddedArt = false;

      try {
        const metadata = await mm.parseFile(fullPath, { skipCovers: false, duration: false });
        artist = metadata.common.artist || metadata.common.albumartist || '';
        album = metadata.common.album || '';
        title = metadata.common.title || entry.name;
        hasEmbeddedArt = (metadata.common.picture || []).length > 0;
      } catch {}

      const stats = fs.statSync(fullPath);
      children.push({
        type: 'file',
        name: entry.name,
        path: fullPath,
        size: stats.size,
        artist,
        album,
        title,
        hasEmbeddedArt,
      });
    }

    // Check for folder art
    const folderArt = entries
      .filter(e => e.isFile() && artNames.has(e.name.toLowerCase()))
      .map(e => e.name);

    res.json({
      success: true,
      path: folderPath,
      name: path.basename(folderPath),
      folderArt,
      children,
    });
  } catch (err) {
    logger.error('BROWSE', 'Browse failed', { path: folderPath, error: err.message });
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
