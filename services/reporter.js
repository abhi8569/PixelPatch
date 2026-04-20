/**
 * Report Generator — Produces comprehensive before/after comparison reports.
 */

/**
 * Generate a full report from folder operation results.
 * @param {object[]} folderReports - array from artOperations.processAll
 * @param {number} startTime - Date.now() when operation started
 * @returns {object} complete report
 */
function generateReport(folderReports, startTime) {
  const endTime = Date.now();

  let totalFolders = folderReports.length;
  let uniformFolders = 0;
  let mixedFolders = 0;
  let totalTracks = 0;
  let tracksEmbedded = 0;
  let tracksReplaced = 0;
  let tracksSkipped = 0;
  let tracksErrored = 0;
  let folderArtCreated = 0;
  let folderArtRenamed = 0;
  let totalSizeBefore = 0;
  let totalSizeAfter = 0;
  let artSourceCounts = {};

  const folderSummaries = [];

  for (const folder of folderReports) {
    if (folder.classification === 'uniform') uniformFolders++;
    else if (folder.classification === 'mixed') mixedFolders++;

    let folderSizeBefore = 0;
    let folderSizeAfter = 0;
    let folderEmbedded = 0;
    let folderReplaced = 0;
    let folderSkipped = 0;
    let folderErrors = 0;

    for (const file of folder.files) {
      totalTracks++;
      folderSizeBefore += file.sizeBefore;
      folderSizeAfter += file.sizeAfter;

      switch (file.action) {
        case 'embedded':
          tracksEmbedded++;
          folderEmbedded++;
          break;
        case 'replaced':
          tracksReplaced++;
          folderReplaced++;
          break;
        case 'skipped':
          tracksSkipped++;
          folderSkipped++;
          break;
        case 'error':
          tracksErrored++;
          folderErrors++;
          break;
      }

      if (file.source && file.action !== 'skipped' && file.action !== 'error') {
        artSourceCounts[file.source] = (artSourceCounts[file.source] || 0) + 1;
      }
    }

    totalSizeBefore += folderSizeBefore;
    totalSizeAfter += folderSizeAfter;

    // Count folder art operations
    for (const op of folder.operations) {
      if (op.type === 'folderArtCreated') folderArtCreated++;
      if (op.type === 'folderArtRenamed') folderArtRenamed++;
    }

    folderSummaries.push({
      path: folder.path,
      name: folder.name,
      classification: folder.classification,
      primaryAlbum: folder.primaryAlbum,
      primaryArtist: folder.primaryArtist,
      trackCount: folder.files.length,
      embedded: folderEmbedded,
      replaced: folderReplaced,
      skipped: folderSkipped,
      errors: folderErrors,
      sizeBefore: folderSizeBefore,
      sizeAfter: folderSizeAfter,
      sizeDelta: folderSizeAfter - folderSizeBefore,
      operations: folder.operations,
      files: folder.files,
      folderArtBefore: folder.folderArtBefore,
      folderArtAfter: folder.folderArtAfter,
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    duration: endTime - startTime,
    durationFormatted: formatDuration(endTime - startTime),
    summary: {
      totalFolders,
      uniformFolders,
      mixedFolders,
      totalTracks,
      tracksEmbedded,
      tracksReplaced,
      tracksSkipped,
      tracksErrored,
      folderArtCreated,
      folderArtRenamed,
      totalSizeBefore,
      totalSizeAfter,
      totalSizeDelta: totalSizeAfter - totalSizeBefore,
      totalSizeBeforeFormatted: formatBytes(totalSizeBefore),
      totalSizeAfterFormatted: formatBytes(totalSizeAfter),
      totalSizeDeltaFormatted: formatBytes(totalSizeAfter - totalSizeBefore),
      artSourceCounts,
    },
    folders: folderSummaries,
  };
}

/**
 * Export report as CSV string.
 */
function reportToCSV(report) {
  const headers = [
    'Folder',
    'File',
    'Artist',
    'Album',
    'Title',
    'Had Art Before',
    'Has Art After',
    'Action',
    'Source',
    'Size Before (bytes)',
    'Size After (bytes)',
    'Size Delta (bytes)',
    'Error',
  ];

  const rows = [headers.join(',')];

  for (const folder of report.folders) {
    for (const file of folder.files) {
      rows.push(
        [
          csvEscape(folder.name),
          csvEscape(file.name),
          csvEscape(file.artist),
          csvEscape(file.album),
          csvEscape(file.title),
          file.hadEmbeddedArt ? 'Yes' : 'No',
          file.hasEmbeddedArtAfter ? 'Yes' : 'No',
          file.action,
          csvEscape(file.source || ''),
          file.sizeBefore,
          file.sizeAfter,
          file.sizeAfter - file.sizeBefore,
          csvEscape(file.error || ''),
        ].join(',')
      );
    }
  }

  return rows.join('\n');
}

function csvEscape(str) {
  if (!str) return '""';
  const escaped = String(str).replace(/"/g, '""');
  return `"${escaped}"`;
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const sign = bytes < 0 ? '-' : bytes > 0 ? '+' : '';
  const abs = Math.abs(bytes);
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(abs) / Math.log(1024));
  const val = (abs / Math.pow(1024, i)).toFixed(2);
  return `${sign}${val} ${sizes[i]}`;
}

function formatDuration(ms) {
  if (ms < 1000) return `${ms}ms`;
  const secs = Math.floor(ms / 1000);
  const mins = Math.floor(secs / 60);
  const remainSecs = secs % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${remainSecs}s`;
}

module.exports = { generateReport, reportToCSV, formatBytes, formatDuration };
