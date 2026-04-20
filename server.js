const express = require('express');
const cors = require('cors');
const path = require('path');
const apiRoutes = require('./routes/api');

const app = express();
const PORT = process.env.PORT || 8765;

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// API routes
app.use('/api', apiRoutes);

// SPA fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, '127.0.0.1', () => {
  const logger = require('./services/logger');
  logger.info('SERVER', `CoverArt Manager started on http://localhost:${PORT}`);
  logger.info('SERVER', `Log file: ${logger.getLogPath()}`);
  console.log(`\n  ╔══════════════════════════════════════════╗`);
  console.log(`  ║   🎵  CoverArt Manager is running!       ║`);
  console.log(`  ║                                          ║`);
  console.log(`  ║   Open: http://localhost:${PORT}            ║`);
  console.log(`  ║   Logs: data/logs/                       ║`);
  console.log(`  ╚══════════════════════════════════════════╝\n`);
});
