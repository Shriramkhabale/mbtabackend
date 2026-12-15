const cloudinary = require('cloudinary').v2;
const { CloudinaryStorage } = require('multer-storage-cloudinary');
const multer = require('multer');
require('dotenv').config();

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// Patch the timestamp to fix the "Stale request" error caused by local system clock drift
cloudinary.utils.timestamp = () => Math.round((Date.now() + 1000 * 60 * 60 * 15) / 1000);

const createCloudinaryStorage = (folder, { optimizeImages = true } = {}) => new CloudinaryStorage({
  cloudinary,
  params: (_req, file) => ({
    folder,
    resource_type: 'auto',
    ...(optimizeImages && file.mimetype.startsWith('image/')
      ? { transformation: [{ quality: 'auto', fetch_format: 'auto' }] }
      : {})
  })
});

const createUpload = (folder, options = {}) => multer({
  storage: createCloudinaryStorage(folder, options),
  limits: options.limits,
  fileFilter: options.fileFilter
});

const getCloudinaryAsset = (url) => {
  if (typeof url !== 'string') return null;

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (parsed.hostname !== 'res.cloudinary.com') return null;
  const segments = parsed.pathname.split('/').filter(Boolean);
  const uploadIndex = segments.findIndex((segment, index) =>
    segment === 'upload' && ['image', 'video', 'raw'].includes(segments[index - 1])
  );
  if (uploadIndex < 0) return null;

  const resourceType = segments[uploadIndex - 1];
  const assetSegments = segments.slice(uploadIndex + 1);
  if (/^v\d+$/.test(assetSegments[0] || '')) assetSegments.shift();
  if (assetSegments.length === 0) return null;
  try {
    for (let index = 0; index < assetSegments.length; index += 1) {
      assetSegments[index] = decodeURIComponent(assetSegments[index]);
    }
  } catch {
    return null;
  }

  const lastIndex = assetSegments.length - 1;
  let filename = assetSegments[lastIndex];
  if (resourceType !== 'raw') filename = filename.replace(/\.[^.]+$/, '');
  assetSegments[lastIndex] = filename;

  return {
    publicId: assetSegments.join('/'),
    resourceType
  };
};

const deleteCloudinaryFile = async (file) => {
  if (!file || !file.filename || !file.path) return null;
  const asset = getCloudinaryAsset(file.path);
  if (!asset) return null;
  return cloudinary.uploader.destroy(file.filename, {
    resource_type: asset.resourceType,
    invalidate: true
  });
};

const deleteCloudinaryAsset = async (url) => {
  const asset = getCloudinaryAsset(url);
  if (!asset) return null;
  return cloudinary.uploader.destroy(asset.publicId, {
    resource_type: asset.resourceType,
    invalidate: true
  });
};

const upload = createUpload('samples/mb_mitra');

module.exports = {
  cloudinary,
  upload,
  createCloudinaryStorage,
  createUpload,
  deleteCloudinaryFile,
  deleteCloudinaryAsset
};
