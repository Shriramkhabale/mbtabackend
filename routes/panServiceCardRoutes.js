const express = require('express');
const crypto = require('crypto');
const multer = require('multer');
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const PanServiceCard = require('../models/PanServiceCard');
const { verifySessionToken } = require('../utils/sessionToken');

const router = express.Router();
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const IMAGE_TYPES = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp'
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_SIZE, files: 1 },
  fileFilter: (req, file, callback) => {
    if (!IMAGE_TYPES[file.mimetype]) {
      return callback(new Error('Only JPG, PNG, and WebP images are supported.'));
    }
    callback(null, true);
  }
});

let publicR2Client;
const getPublicR2Client = () => {
  if (!publicR2Client) {
    const endpoint = process.env.R2_PUBLIC_ENDPOINT?.trim();
    const accessKeyId = process.env.R2_PUBLIC_ACCESS_KEY_ID?.trim();
    const secretAccessKey = process.env.R2_PUBLIC_SECRET_ACCESS_KEY?.trim();
    if (!endpoint || !accessKeyId || !secretAccessKey) {
      throw new Error('Cloudflare R2 public storage is not configured.');
    }
    publicR2Client = new S3Client({
      region: 'auto',
      endpoint,
      credentials: { accessKeyId, secretAccessKey }
    });
  }
  return publicR2Client;
};

const requireAdmin = (req, res, next) => {
  const match = /^Bearer\s+(.+)$/i.exec(req.get('authorization') || '');
  const session = match && verifySessionToken(match[1], ['admin']);
  if (!session) {
    return res.status(401).json({ success: false, message: 'Admin authentication is required.' });
  }
  next();
};

const uploadImage = (req, res, next) => {
  upload.single('image')(req, res, error => {
    if (!error) return next();
    const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    return res.status(status).json({ success: false, message: error.message });
  });
};

const isValidCardId = cardId => /^[a-z0-9_-]{1,80}$/.test(cardId);

const hasValidImageSignature = file => {
  const { buffer, mimetype } = file;
  if (mimetype === 'image/jpeg') return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mimetype === 'image/png') return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mimetype === 'image/webp') {
    return buffer.length >= 12 &&
      buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP';
  }
  return false;
};

const uploadToPublicR2 = async (file, cardId) => {
  const bucket = process.env.R2_PUBLIC_BUCKET_NAME?.trim();
  const baseUrl = process.env.R2_PUBLIC_BASE_URL?.trim().replace(/\/+$/, '');
  if (!bucket || !baseUrl) throw new Error('Cloudflare R2 public storage is not configured.');

  const extension = IMAGE_TYPES[file.mimetype];
  const key = `mbta/pan-service-cards/${cardId}/${Date.now()}_${crypto.randomBytes(8).toString('hex')}${extension}`;
  await getPublicR2Client().send(new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: file.buffer,
    ContentType: file.mimetype
  }));
  return `${baseUrl}/${key}`;
};

const getR2Key = imageUrl => {
  if (!imageUrl || typeof imageUrl !== 'string') return '';
  const baseUrl = (process.env.R2_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  if (!baseUrl || !imageUrl.startsWith(`${baseUrl}/`)) return '';
  const key = imageUrl.slice(baseUrl.length + 1);
  return key.startsWith('mbta/pan-service-cards/') ? key : '';
};

const deleteFromPublicR2 = async imageUrl => {
  const key = getR2Key(imageUrl);
  const bucket = process.env.R2_PUBLIC_BUCKET_NAME?.trim();
  if (!key || !bucket) return;
  await getPublicR2Client().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
};

router.get('/', async (req, res) => {
  try {
    const cards = await PanServiceCard.find({}, 'cardId title imageUrl -_id').lean();
    return res.json({ success: true, cards });
  } catch (error) {
    console.error('Failed to load PAN service cards:', error);
    return res.status(500).json({ success: false, message: 'Unable to load PAN service cards.' });
  }
});

router.put('/:cardId', requireAdmin, uploadImage, async (req, res) => {
  const { cardId } = req.params;
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  if (!isValidCardId(cardId)) {
    return res.status(400).json({ success: false, message: 'Invalid PAN service card ID.' });
  }
  if (!title || title.length > 120) {
    return res.status(400).json({ success: false, message: 'A title of 1 to 120 characters is required.' });
  }
  if (req.file && !hasValidImageSignature(req.file)) {
    return res.status(400).json({ success: false, message: 'The uploaded file is not a valid JPG, PNG, or WebP image.' });
  }

  let uploadedImageUrl = '';
  try {
    const existing = await PanServiceCard.findOne({ cardId });
    const imageUrl = req.body?.removeImage === 'true'
      ? ''
      : req.file
        ? (uploadedImageUrl = await uploadToPublicR2(req.file, cardId))
        : existing?.imageUrl || '';

    const card = await PanServiceCard.findOneAndUpdate(
      { cardId },
      { $set: { title, imageUrl } },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    ).lean();

    if (existing?.imageUrl && existing.imageUrl !== imageUrl) {
      try {
        await deleteFromPublicR2(existing.imageUrl);
      } catch (cleanupError) {
        console.error('Failed to remove the replaced PAN service image:', cleanupError);
      }
    }
    return res.json({ success: true, card: { cardId: card.cardId, title: card.title, imageUrl: card.imageUrl } });
  } catch (error) {
    if (uploadedImageUrl) {
      try {
        await deleteFromPublicR2(uploadedImageUrl);
      } catch (cleanupError) {
        console.error('Failed to clean up an unreferenced PAN service image:', cleanupError);
      }
    }
    console.error(`Failed to save PAN service card ${cardId}:`, error);
    return res.status(500).json({ success: false, message: 'Unable to save PAN service card.' });
  }
});

router.delete('/:cardId', requireAdmin, async (req, res) => {
  const { cardId } = req.params;
  if (!isValidCardId(cardId)) {
    return res.status(400).json({ success: false, message: 'Invalid PAN service card ID.' });
  }
  try {
    const existing = await PanServiceCard.findOneAndDelete({ cardId });
    if (existing?.imageUrl) {
      try {
        await deleteFromPublicR2(existing.imageUrl);
      } catch (cleanupError) {
        console.error('Failed to remove the reset PAN service image:', cleanupError);
      }
    }
    return res.json({ success: true });
  } catch (error) {
    console.error(`Failed to reset PAN service card ${cardId}:`, error);
    return res.status(500).json({ success: false, message: 'Unable to reset PAN service card.' });
  }
});

module.exports = router;
