/**
 * Logger Service — File-based logging for all operations.
 * Logs are written to data/logs/ with daily rotation.
 */
const fs = require('fs');
const path = require('path');

const LOGS_DIR = path.join(__dirname, '..', 'data', 'logs');

// Ensure log directory exists
if (!fs.existsSync(LOGS_DIR)) fs.mkdirSync(LOGS_DIR, { recursive: true });

/**
 * Get today's log filename (YYYY-MM-DD.log)
 */
function getLogFile() {
  const d = new Date();
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return path.join(LOGS_DIR, `${date}.log`);
}

/**
 * Format a log line with timestamp
 */
function formatLine(level, category, message, details = null) {
  const ts = new Date().toISOString();
  let line = `[${ts}] [${level.toUpperCase()}] [${category}] ${message}`;
  if (details) {
    if (typeof details === 'object') {
      try { line += ' | ' + JSON.stringify(details); } catch { line += ' | [unserializable]'; }
    } else {
      line += ` | ${details}`;
    }
  }
  return line;
}

/**
 * Write a log line to the daily log file
 */
function write(level, category, message, details = null) {
  const line = formatLine(level, category, message, details);
  try {
    fs.appendFileSync(getLogFile(), line + '\n');
  } catch (err) {
    console.error('[Logger] Write failed:', err.message);
  }
  // Also print to console for dev
  const consoleFn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  consoleFn(line);
}

// Public API
const logger = {
  info: (category, message, details) => write('info', category, message, details),
  warn: (category, message, details) => write('warn', category, message, details),
  error: (category, message, details) => write('error', category, message, details),
  success: (category, message, details) => write('success', category, message, details),

  /**
   * Log the start of an operation with a separator
   */
  operation(opType, details) {
    const sep = '═'.repeat(60);
    const line = `\n${sep}\n  OPERATION: ${opType}\n  Time: ${new Date().toISOString()}\n${sep}`;
    try { fs.appendFileSync(getLogFile(), line + '\n'); } catch {}
    write('info', opType, 'Operation started', details);
  },

  /**
   * Log the end of an operation
   */
  operationEnd(opType, summary) {
    write('info', opType, 'Operation completed', summary);
    const sep = '─'.repeat(60);
    try { fs.appendFileSync(getLogFile(), sep + '\n\n'); } catch {}
  },

  /**
   * Get the path to today's log file
   */
  getLogPath() { return getLogFile(); },

  /**
   * Get the logs directory
   */
  getLogsDir() { return LOGS_DIR; },
};

module.exports = logger;
