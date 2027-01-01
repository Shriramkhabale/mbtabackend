const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const multer = require('multer');

const REQUIRED_ENV_VARS = [
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET_NAME',
  'R2_ENDPOINT',
];

let cachedClient = null;

/**
 * Validates that all required Cloudflare R2 environment variables are present.
 */
function validateR2Config() {
  const missing = REQUIRED_ENV_VARS.filter((name) => !String(process.env[name] || '').trim());
  if (missing.length > 0) {
    return { valid: false, missing };
  }
  return {
    valid: true,
    missing: [],
    config: {
      accountId: process.env.R2_ACCOUNT_ID.trim(),
      bucketName: process.env.R2_BUCKET_NAME.trim(),
      endpoint: process.env.R2_ENDPOINT.trim(),
    },
  };
}

/**
 * Returns a configured S3Client for Cloudflare R2, or throws a clear error if misconfigured.
 */
function getR2Client() {
  const check = validateR2Config();
  if (!check.valid) {
    throw new Error(`Cloudflare R2 is not configured. Missing env vars: ${check.missing.join(', ')}`);
  }
  if (!cachedClient) {
    cachedClient = new S3Client({
      region: 'auto',
      endpoint: check.config.endpoint,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID.trim(),
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY.trim(),
      },
    });
  }
  return cachedClient;
}

/**
 * Uploads a buffer/stream to the private R2 bucket.
 */
async function uploadFileToR2({ key, body, contentType = 'application/octet-stream', metadata = {} }) {
  if (!key) throw new Error('R2 object key is required.');
  if (!body) throw new Error('R2 upload body is required.');

  const client = getR2Client();
  const bucket = process.env.R2_BUCKET_NAME.trim();

  await client.send(new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: body,
    ContentType: contentType,
    Metadata: metadata,
  }));

  return {
    bucket,
    key,
    contentType,
  };
}

/**
 * Retrieves an object stream and metadata from the private R2 bucket.
 */
async function getObjectFromR2(key) {
  if (!key) throw new Error('R2 object key is required.');

  const client = getR2Client();
  const bucket = process.env.R2_BUCKET_NAME.trim();

  const response = await client.send(new GetObjectCommand({
    Bucket: bucket,
    Key: key,
  }));

  return {
    body: response.Body,
    contentType: response.ContentType || 'application/octet-stream',
    contentLength: response.ContentLength,
    metadata: response.Metadata || {},
  };
}

/**
 * Generates a short-lived presigned download URL for a private R2 object.
 */
async function getPresignedDownloadUrl(key, expiresInSeconds = 300) {
  if (!key) throw new Error('R2 object key is required.');

  const client = getR2Client();
  const bucket = process.env.R2_BUCKET_NAME.trim();

  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: key,
  });

  return getSignedUrl(client, command, { expiresIn: expiresInSeconds });
}

/**
 * Deletes an object from the private R2 bucket.
 */
async function deleteObjectFromR2(key) {
  if (!key) throw new Error('R2 object key is required.');

  const client = getR2Client();
  const bucket = process.env.R2_BUCKET_NAME.trim();

  await client.send(new DeleteObjectCommand({
    Bucket: bucket,
    Key: key,
  }));

  return { deleted: true, key };
}

async function purgeExpiredObjectsFromR2(prefix, maxAgeMs, now = Date.now()) {
  if (!prefix) throw new Error('R2 object prefix is required.');
  if (!Number.isFinite(maxAgeMs) || maxAgeMs < 0) {
    throw new Error('A non-negative R2 object retention period is required.');
  }

  const client = getR2Client();
  const bucket = process.env.R2_BUCKET_NAME.trim();
  let continuationToken;
  let deletedCount = 0;

  do {
    const page = await client.send(new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: prefix,
      ContinuationToken: continuationToken,
    }));

    for (const object of page.Contents || []) {
      const modifiedAt = object.LastModified ? new Date(object.LastModified).getTime() : NaN;
      if (object.Key && Number.isFinite(modifiedAt) && now - modifiedAt >= maxAgeMs) {
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: object.Key }));
        deletedCount += 1;
      }
    }

    continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (continuationToken);

  return deletedCount;
}

/**
 * Creates a multer memory-storage middleware respecting size and file-type limits.
 */
function createR2MemoryUpload({ limits, fileFilter } = {}) {
  return multer({
    storage: multer.memoryStorage(),
    limits,
    fileFilter,
  });
}

module.exports = {
  REQUIRED_ENV_VARS,
  validateR2Config,
  getR2Client,
  uploadFileToR2,
  getObjectFromR2,
  getPresignedDownloadUrl,
  deleteObjectFromR2,
  purgeExpiredObjectsFromR2,
  createR2MemoryUpload,
};
