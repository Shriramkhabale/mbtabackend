const express = require('express');
const router = express.Router();
const { memoryUpload, uploadBufferToGridFS, streamFileFromGridFS } = require('../utils/gridfsStorage');

const upload = memoryUpload({ maxSizeBytes: 15 * 1024 * 1024 });

router.post('/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded.' });
    }
    const fileId = await uploadBufferToGridFS(req.file.buffer, {
      filename: req.file.originalname,
      contentType: req.file.mimetype,
      metadata: { module: req.body?.module || 'admin-upload' },
    });
    return res.status(201).json({
      success: true,
      fileId,
      url: `/api/files/${fileId}`,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message || 'Upload failed.' });
  }
});

router.get('/:id', (req, res) => {
  return streamFileFromGridFS(req.params.id, res, {
    download: req.query.download === '1' || req.query.download === 'true',
  });
});

router.get('/:id/download', (req, res) => {
  return streamFileFromGridFS(req.params.id, res, { download: true });
});

module.exports = router;
