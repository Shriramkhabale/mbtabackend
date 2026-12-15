const test = require('node:test');
const assert = require('node:assert/strict');
const {
  cloudinary,
  createCloudinaryStorage,
  createUpload,
  deleteCloudinaryAsset
} = require('../cloudinaryConfig');

test('Cloudinary storage uses auto resource detection and only transforms images', async () => {
  const storage = createCloudinaryStorage('mbta/test');
  const imageParams = await storage.params({}, { mimetype: 'image/png' });
  const pdfParams = await storage.params({}, { mimetype: 'application/pdf' });

  assert.equal(imageParams.folder, 'mbta/test');
  assert.equal(imageParams.resource_type, 'auto');
  assert.deepEqual(imageParams.transformation, [{ quality: 'auto', fetch_format: 'auto' }]);
  assert.equal(pdfParams.resource_type, 'auto');
  assert.equal(pdfParams.transformation, undefined);
});

test('Cloudinary upload middleware supports the configured multer options', () => {
  const fileFilter = () => {};
  const upload = createUpload('mbta/test', {
    limits: { fileSize: 1024 },
    fileFilter
  });

  assert.equal(typeof upload.single, 'function');
  assert.equal(typeof upload.fields, 'function');
});

test('Cloudinary deletion derives public IDs and resource types from secure URLs', async () => {
  const originalDestroy = cloudinary.uploader.destroy;
  const calls = [];
  cloudinary.uploader.destroy = async (...args) => {
    calls.push(args);
    return { result: 'ok' };
  };

  try {
    await deleteCloudinaryAsset('https://res.cloudinary.com/demo/image/upload/v123/mbta/assets/logo.png');
    await deleteCloudinaryAsset('https://res.cloudinary.com/demo/raw/upload/v456/mbta/forms/form.pdf');
  } finally {
    cloudinary.uploader.destroy = originalDestroy;
  }

  assert.deepEqual(calls, [
    ['mbta/assets/logo', { resource_type: 'image', invalidate: true }],
    ['mbta/forms/form.pdf', { resource_type: 'raw', invalidate: true }]
  ]);
});
