import clipboard from 'clipboardy';

const MAX_HISTORY = 15;
const history = [];
let lastSeen = '';

function recordHistory(text) {
  if (!text || typeof text !== 'string') return;
  const trimmed = text.trim();
  if (!trimmed) return;
  const existingIdx = history.findIndex((h) => h.text === text);
  if (existingIdx !== -1) history.splice(existingIdx, 1);
  history.unshift({ text, timestamp: Date.now() });
  if (history.length > MAX_HISTORY) history.length = MAX_HISTORY;
}

export function registerClipboardRoutes(app, { broadcast, getClientCount }) {
  // Poll native host clipboard every 2s only when at least 1 live browser is connected
  const timer = setInterval(async () => {
    if (getClientCount() === 0) return;
    try {
      const current = await clipboard.read();
      if (current && current !== lastSeen) {
        lastSeen = current;
        recordHistory(current);
        broadcast({ type: 'clipboard', text: current, history });
      }
    } catch {
      // Clipboard may contain non-text (e.g. an image) — safely ignore
    }
  }, 2000);

  app.get('/api/clipboard', async (_req, res) => {
    try {
      let current = '';
      try {
        current = await clipboard.read();
        if (current) {
          lastSeen = current;
          recordHistory(current);
        }
      } catch {
        current = lastSeen;
      }
      res.json({ text: current, history });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/clipboard', async (req, res) => {
    try {
      const text = String(req.body?.text ?? '');
      if (!text.trim()) {
        return res.status(400).json({ error: 'Clipboard text cannot be empty' });
      }
      await clipboard.write(text);
      lastSeen = text;
      recordHistory(text);
      broadcast({ type: 'clipboard', text, history });
      res.json({ status: 'ok', text, history });
    } catch (err) {
      res.status(500).json({ error: 'Failed to write clipboard', details: err.message });
    }
  });

  return {
    stop: () => clearInterval(timer)
  };
}
