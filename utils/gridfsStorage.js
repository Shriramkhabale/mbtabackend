const mongoose = require('mongoose');
const multer = require('multer');
const path = require('path');
const { Readable } = require('stream');
const cloudinary = require('../cloudinaryConfig');

const BUCKET_NAME = 'admin_files';

const getBucket = () => {
  if (!mongoose.connection || !mongoose.connection.db) {
    throw new Error('MongoDB connection is not ready for GridFS.');
  }
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
    bucketName: BUCKET_NAME,
  });
};

const memoryUpload = (opts = {}) =>
  multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: opts.maxSizeBytes || 15 * 1024 * 1024 },
    fileFilter: opts.fileFilter || undefined,
  });

const uploadToCloudinaryBuffer = (buffer, { filename, folder = 'mbta_admin_uploads' }) =>
  new Promise((resolve) => {
    try {
      if (!cloudinary || !cloudinary.uploader) return resolve(null);
      const stream = cloudinary.uploader.upload_stream(
        { folder, resource_type: 'auto', public_id: `${Date.now()}-${path.parse(filename || 'file').name}` },
        (err, result) => {
          if (err || !result) return resolve(null);
          resolve({ url: result.secure_url, publicId: result.public_id });
        }
      );
      Readable.from(buffer).pipe(stream);
    } catch {
      resolve(null);
    }
  });

const uploadBufferToGridFS = async (buffer, { filename, contentType, metadata = {} }) => {
  const cloud = await uploadToCloudinaryBuffer(buffer, { filename });
  return new Promise((resolve, reject) => {
    try {
      const bucket = getBucket();
      const uploadStream = bucket.openUploadStream(filename || `file-${Date.now()}`, {
        contentType: contentType || 'application/octet-stream',
        metadata: {
          ...metadata,
          cloudinaryUrl: cloud?.url || '',
          cloudinaryPublicId: cloud?.publicId || '',
          uploadedAt: new Date(),
        },
      });
      Readable.from(buffer)
        .pipe(uploadStream)
        .on('error', reject)
        .on('finish', () => resolve(String(uploadStream.id)));
    } catch (err) {
      reject(err);
    }
  });
};

const streamFileFromGridFS = async (fileId, res, { download = false } = {}) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(fileId)) {
      return res.status(404).json({ success: false, message: 'File not found.' });
    }
    const bucket = getBucket();
    const _id = new mongoose.Types.ObjectId(fileId);
    const files = await bucket.find({ _id }).limit(1).toArray();
    if (!files || files.length === 0) {
      return res.status(404).json({ success: false, message: 'File not found.' });
    }
    const fileDoc = files[0];
    res.setHeader('Content-Type', fileDoc.contentType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `${download ? 'attachment' : 'inline'}; filename="${encodeURIComponent(fileDoc.filename || 'file')}"`
    );
    res.setHeader('Cache-Control', 'public, max-age=86400');
    const downloadStream = bucket.openDownloadStream(_id);
    downloadStream.on('error', () => {
      if (!res.headersSent) {
        res.status(404).json({ success: false, message: 'Error reading file.' });
      }
    });
    return downloadStream.pipe(res);
  } catch {
    if (!res.headersSent) {
      return res.status(500).json({ success: false, message: 'Failed to retrieve file.' });
    }
  }
};

const deleteFileFromGridFS = async (fileId) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(fileId)) return false;
    const bucket = getBucket();
    await bucket.delete(new mongoose.Types.ObjectId(fileId));
    return true;
  } catch {
    return false;
  }
};

module.exports = {
  memoryUpload,
  uploadBufferToGridFS,
  streamFileFromGridFS,
  deleteFileFromGridFS,
};
