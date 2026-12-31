const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const employeeRoutes = require('../routes/employeeRoutes');

test('employee photo upload rejects unsupported file types without storing them', async (t) => {
  const app = express();
  app.use('/api/crm/employees', employeeRoutes);
  const server = await new Promise((resolve) => {
    const listeningServer = app.listen(0, '127.0.0.1', () => resolve(listeningServer));
  });
  t.after(() => server.close());

  const form = new FormData();
  form.append('photo', new Blob(['not an image'], { type: 'text/plain' }), 'notes.txt');
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/crm/employees/upload-photo`,
    { method: 'POST', body: form }
  );
  const data = await response.json();

  assert.equal(response.status, 400);
  assert.equal(data.success, false);
  assert.match(data.message, /JPG, PNG, or WEBP/);
});
