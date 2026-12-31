const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const panServiceCardRoutes = require('./panServiceCardRoutes');
const { createSessionToken } = require('../utils/sessionToken');

const startServer = async t => {
  const app = express();
  app.use('/api/pancard/service-cards', panServiceCardRoutes);
  const server = app.listen(0);
  t.after(() => new Promise(resolve => server.close(resolve)));
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  return `http://127.0.0.1:${server.address().port}/api/pancard/service-cards`;
};

test('PAN service card writes require an admin session before processing the request', async t => {
  const url = await startServer(t);
  for (const method of ['PUT', 'DELETE']) {
    const response = await fetch(`${url}/manual_new_pan`, {
      method,
      headers: { Authorization: 'Bearer invalid-token' }
    });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).success, false);
  }
});

test('PAN service card uploads reject files with invalid image content', async t => {
  const previousJwtKey = process.env.JWT_KEY;
  process.env.JWT_KEY = 'pan-service-card-test-secret';
  t.after(() => {
    if (previousJwtKey === undefined) delete process.env.JWT_KEY;
    else process.env.JWT_KEY = previousJwtKey;
  });

  const url = await startServer(t);
  const body = new FormData();
  body.append('title', 'Test card');
  body.append('image', new Blob(['not really a PNG'], { type: 'image/png' }), 'test.png');
  const response = await fetch(`${url}/manual_new_pan`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${createSessionToken({ userId: 'test-admin', role: 'admin' })}` },
    body
  });

  assert.equal(response.status, 400);
  assert.match((await response.json()).message, /valid JPG, PNG, or WebP/);
});
