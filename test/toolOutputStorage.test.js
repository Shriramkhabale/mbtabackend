const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { Readable } = require('node:stream');
const { S3Client, ListObjectsV2Command, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { saveToolOutput, resolveIncomingDocument } = require('../utils/toolHelpers');
const toolRoutes = require('../routes/toolRoutes');

const R2_ENV = {
  TOOL_OUTPUT_STORAGE: 'r2',
  R2_ACCOUNT_ID: 'test-account',
  R2_ACCESS_KEY_ID: 'test-access-key',
  R2_SECRET_ACCESS_KEY: 'test-secret-key',
  R2_BUCKET_NAME: 'private-test-bucket',
  R2_ENDPOINT: 'https://test-account.r2.cloudflarestorage.com',
  JWT_KEY: 'tool-output-test-secret',
};

test('stores tool results in private R2 and serves them through the authenticated download route', async (t) => {
  const previousEnv = Object.fromEntries(Object.keys(R2_ENV).map((key) => [key, process.env[key]]));
  const originalSend = S3Client.prototype.send;
  const objects = new Map();

  Object.assign(process.env, R2_ENV);
  S3Client.prototype.send = async function (command) {
    if (command instanceof ListObjectsV2Command) {
      return { Contents: [] };
    }
    if (command instanceof PutObjectCommand) {
      objects.set(command.input.Key, {
        body: command.input.Body,
        contentType: command.input.ContentType,
        metadata: command.input.Metadata,
      });
      return {};
    }
    if (command instanceof GetObjectCommand) {
      const stored = objects.get(command.input.Key);
      if (!stored) {
        const error = new Error('Object not found.');
        error.name = 'NoSuchKey';
        error.$metadata = { httpStatusCode: 404 };
        throw error;
      }
      return {
        Body: Readable.from([stored.body]),
        ContentType: stored.contentType,
        ContentLength: stored.body.length,
        Metadata: stored.metadata,
      };
    }
    if (command instanceof DeleteObjectCommand) {
      objects.delete(command.input.Key);
      return {};
    }
    throw new Error(`Unexpected R2 command: ${command.constructor.name}`);
  };

  const app = express();
  app.use('/api/tools', toolRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));

  t.after(async () => {
    S3Client.prototype.send = originalSend;
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  const saved = await saveToolOutput(Buffer.from('%PDF-1.7 private test document'), 'pdf', 'test_tool', 'MBTAR001');
  assert.equal(saved.filePath, null);
  assert.match(saved.storageKey, /^tool-results\/test_tool_MBTAR001_/);

  const transferred = await resolveIncomingDocument({
    fileUrl: saved.fileUrl,
    expectedType: 'any',
    userId: 'MBTAR001',
    role: 'retailer',
  });
  assert.equal(transferred.buffer.toString(), '%PDF-1.7 private test document');

  const response = await fetch(`http://127.0.0.1:${server.address().port}${saved.fileUrl}`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  assert.equal(await response.text(), '%PDF-1.7 private test document');
});
