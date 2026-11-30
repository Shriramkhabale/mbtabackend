const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const path = require('path');
const fs = require('fs');
const http = require('http');

// Setup mock express app with panCardRoutes
const panCardRoutes = require('./panCardRoutes');
const app = express();
app.use(express.json());
app.use('/api/pancard', panCardRoutes);

test('HTTP POST /api/pancard/reduce-file: End-to-end upload, compression and verification', async (t) => {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(() => {
    server.close();
  });

  await t.test('Successfully compresses uploaded JPG image to <= 45 KB via HTTP API', async () => {
    // Generate 1000x1000 JPG in memory
    const { spawnSync } = require('child_process');
    const { getPythonExecutable } = require('../utils/toolHelpers');
    const tempJpg = path.join(__dirname, '..', 'uploads', 'temp', `http_test_${Date.now()}.jpg`);
    const safeJpgPath = tempJpg.replace(/\\/g, '/');

    spawnSync(getPythonExecutable(), [
      '-c',
      `
from PIL import Image
img = Image.new('RGB', (1400, 1000), color=(180, 80, 20))
for y in range(0, 1000, 40):
    for x in range(0, 1400, 40):
        img.paste(((x*2)%255, (y*4)%255, (x+y)%255), (x, y, x+30, y+30))
img.save('${safeJpgPath}', quality=95)
`
    ]);

    const fileBuf = fs.readFileSync(tempJpg);
    const blob = new Blob([fileBuf], { type: 'image/jpeg' });
    const formData = new FormData();
    formData.append('file', blob, 'sample_photo.jpg');

    const res = await fetch(`${baseUrl}/api/pancard/reduce-file`, {
      method: 'POST',
      body: formData
    });

    const json = await res.json();
    assert.equal(res.status, 200);
    assert.equal(json.success, true);
    assert.equal(json.fileType, 'image');
    assert.ok(json.compressedSize <= 46080, `Expected <= 46080, got ${json.compressedSize}`);
    assert.ok(json.dataUrl.startsWith('data:image/jpeg;base64,'));
    assert.equal(json.downloadName, 'compressed_sample_photo.jpg');

    try { fs.unlinkSync(tempJpg); } catch (e) {}
  });

  await t.test('Rejects non-image and non-PDF file with 400 status', async () => {
    const textBlob = new Blob(['invalid test content'], { type: 'text/plain' });
    const formData = new FormData();
    formData.append('file', textBlob, 'notes.txt');

    const res = await fetch(`${baseUrl}/api/pancard/reduce-file`, {
      method: 'POST',
      body: formData
    });

    const json = await res.json();
    assert.equal(res.status, 400);
    assert.equal(json.success, false);
    assert.match(json.message, /Unsupported file format/);
  });
});
