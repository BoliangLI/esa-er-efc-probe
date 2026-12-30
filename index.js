const express = require('express');

const app = express();
app.use(express.text({ type: '*/*', limit: '1mb' }));

app.all('*', (req, res) => {
  const openNextHeaders = {};
  for (const [k, v] of Object.entries(req.headers)) {
    const lower = k.toLowerCase();
    if (
      lower.startsWith('x-opennext-') ||
      lower.startsWith('x-middleware-') ||
      lower.startsWith('x-esa-er-') ||
      lower === 'x-forwarded-host' ||
      lower === 'host' ||
      lower === 'cookie' ||
      lower === 'authorization'
    ) {
      openNextHeaders[lower] = v;
    }
  }

  res.setHeader('x-efc-handled', 'true');
  res.json({
    ok: true,
    runtime: 'efc-nodejs',
    nodeVersion: process.version,
    timestamp: new Date().toISOString(),
    request: {
      method: req.method,
      originalUrl: req.originalUrl,
      path: req.path,
      query: req.query,
      body: typeof req.body === 'string' && req.body.length > 0 ? req.body : undefined,
    },
    receivedOpenNextHeaders: openNextHeaders,
    allHeaders: req.headers,
  });
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, '0.0.0.0', () => {
  console.log(`[esa-er-efc-probe] Express EFC listening on 0.0.0.0:${port}`);
});
