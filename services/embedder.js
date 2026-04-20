/**
 * Embedder — Read/write ONLY the cover art picture tag in audio files.
 * CRITICAL: This module must NEVER modify any metadata besides the picture/cover art.
 *
 * Uses node-taglib-sharp for cross-format metadata writing.
 */
const fs = require('fs');
const path = require('path');
const TagLib = require('node-taglib-sharp');

/**
 * Embed cover art into an audio file.
 * ONLY modifies the picture tag. All other metadata is preserved untouched.
 *
 * @param {string} filePath - absolute path to the audio file
 * @param {Buffer} imageBuffer - JPEG image buffer
 * @param {string} mimeType - image MIME type (default: 'image/jpeg')
 * @param {boolean} overwrite - if true, replace existing art; if false, skip files with art
 * @returns {Promise<{success: boolean, action: string, sizeBefore: number, sizeAfter: number, error?: string}>}
 */
async function embedCoverArt(filePath, imageBuffer, mimeType = 'image/jpeg', overwrite = false) {
  const sizeBefore = fs.statSync(filePath).size;

  try {
    const file = TagLib.File.createFromPath(filePath);

    // Check existing pictures
    const existingPictures = file.tag.pictures || [];
    const hasPicture = existingPictures.length > 0;

    if (hasPicture && !overwrite) {
      file.dispose();
      return {
        success: true,
        action: 'skipped',
        reason: 'already has embedded art',
        sizeBefore,
        sizeAfter: sizeBefore,
      };
    }

    // Create the new picture object
    const picture = TagLib.Picture.fromData(
      TagLib.ByteVector.fromByteArray(imageBuffer),
      mimeType,
      TagLib.PictureType.FrontCover,
    );
    picture.description = 'Cover';

    // Set ONLY the pictures tag — nothing else
    file.tag.pictures = [picture];

    // Save the file
    file.save();
    file.dispose();

    const sizeAfter = fs.statSync(filePath).size;

    return {
      success: true,
      action: hasPicture ? 'replaced' : 'embedded',
      sizeBefore,
      sizeAfter,
    };
  } catch (err) {
    return {
      success: false,
      action: 'error',
      error: err.message,
      sizeBefore,
      sizeAfter: sizeBefore,
    };
  }
}

/**
 * Read embedded cover art from a file using node-taglib-sharp.
 * @param {string} filePath
 * @returns {{ buffer: Buffer, mime: string } | null}
 */
function readEmbeddedArt(filePath) {
  try {
    const file = TagLib.File.createFromPath(filePath);
    const pictures = file.tag.pictures || [];

    if (pictures.length === 0) {
      file.dispose();
      return null;
    }

    // Prefer FrontCover type
    const front = pictures.find((p) => p.type === TagLib.PictureType.FrontCover) || pictures[0];

    const buffer = Buffer.from(front.data.toByteArray());
    const mime = front.mimeType || 'image/jpeg';

    file.dispose();
    return { buffer, mime };
  } catch (err) {
    console.error(`[Embedder] Error reading art from ${filePath}:`, err.message);
    return null;
  }
}

/**
 * Remove embedded cover art from an audio file.
 * ONLY removes the picture tag. All other metadata is preserved untouched.
 *
 * @param {string} filePath - absolute path to the audio file
 * @returns {{success: boolean, action: string, sizeBefore: number, sizeAfter: number, error?: string}}
 */
function removeEmbeddedArt(filePath) {
  const sizeBefore = fs.statSync(filePath).size;

  try {
    const file = TagLib.File.createFromPath(filePath);
    const existingPictures = file.tag.pictures || [];
    const hadPicture = existingPictures.length > 0;

    if (!hadPicture) {
      file.dispose();
      return {
        success: true,
        action: 'skipped',
        reason: 'no embedded art to remove',
        sizeBefore,
        sizeAfter: sizeBefore,
      };
    }

    // Clear ONLY the pictures tag — nothing else
    file.tag.pictures = [];
    file.save();
    file.dispose();

    const sizeAfter = fs.statSync(filePath).size;

    return {
      success: true,
      action: 'removed',
      sizeBefore,
      sizeAfter,
    };
  } catch (err) {
    return {
      success: false,
      action: 'error',
      error: err.message,
      sizeBefore,
      sizeAfter: sizeBefore,
    };
  }
}

module.exports = { embedCoverArt, readEmbeddedArt, removeEmbeddedArt };
