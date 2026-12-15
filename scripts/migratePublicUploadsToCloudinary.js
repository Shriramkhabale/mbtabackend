const fs = require('fs/promises');
const path = require('path');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { cloudinary } = require('../cloudinaryConfig');
const SlideBanner = require('../models/SlideBanner');
const HolidayPackage = require('../models/HolidayPackage');

const uploadsRoot = path.join(__dirname, '..', 'uploads');
const publicAssetSets = [
  {
    directory: path.join(uploadsRoot, 'banners'),
    folder: 'mbta/slides-banners',
    routePrefix: '/api/slides-banners/file/',
    model: SlideBanner,
    field: 'masterFile'
  },
  {
    directory: path.join(uploadsRoot, 'holiday-packages'),
    folder: 'mbta/holiday-packages',
    routePrefix: '/api/holiday-packages/file/',
    model: HolidayPackage,
    fields: ['coverImage', 'galleryImages']
  }
];

const isLocalReference = (value, routePrefix, filename, relativeDirectory) => {
  if (typeof value !== 'string') return false;
  const normalized = value.replace(/\\/g, '/');
  return normalized.endsWith(`${routePrefix}${filename}`)
    || normalized.endsWith(`/uploads/${relativeDirectory}/${filename}`)
    || normalized === `uploads/${relativeDirectory}/${filename}`;
};

const referencesLocalAsset = (document, assetSet, filename) => {
  const values = assetSet.fields
    ? assetSet.fields.flatMap((field) => {
      const value = document[field];
      return Array.isArray(value) ? value : [value];
    })
    : [document[assetSet.field]];
  return values.some((value) =>
    isLocalReference(value, assetSet.routePrefix, filename, path.basename(assetSet.directory))
  );
};

const migrateAsset = async (assetSet, filename) => {
  const localPath = path.join(assetSet.directory, filename);
  const documents = await assetSet.model.find({});
  const affected = documents.filter((document) => referencesLocalAsset(document, assetSet, filename));

  if (affected.length === 0) {
    console.log(`Skipped unreferenced local asset: ${filename}`);
    return;
  }

  const upload = await cloudinary.uploader.upload(localPath, {
    folder: assetSet.folder,
    public_id: path.parse(filename).name,
    resource_type: 'image',
    overwrite: true
  });

  for (const document of affected) {
    if (assetSet.fields) {
      for (const field of assetSet.fields) {
        const value = document[field];
        if (Array.isArray(value)) {
          document[field] = value.map((entry) =>
            isLocalReference(entry, assetSet.routePrefix, filename, path.basename(assetSet.directory))
              ? upload.secure_url
              : entry
          );
        } else if (isLocalReference(value, assetSet.routePrefix, filename, path.basename(assetSet.directory))) {
          document[field] = upload.secure_url;
        }
      }
    } else if (isLocalReference(
      document[assetSet.field],
      assetSet.routePrefix,
      filename,
      path.basename(assetSet.directory)
    )) {
      document[assetSet.field] = upload.secure_url;
    }
    await document.save();
  }

  const updatedDocuments = await assetSet.model.find({});
  if (updatedDocuments.some((document) => referencesLocalAsset(document, assetSet, filename))) {
    throw new Error(`Database still references local image ${filename}; keeping the local copy.`);
  }

  await fs.unlink(localPath);
  console.log(`Migrated and removed local image: ${filename}`);
};

const main = async () => {
  if (!process.env.MONGO_URI) {
    throw new Error('MONGO_URI is required to migrate public image references.');
  }

  await mongoose.connect(process.env.MONGO_URI);
  for (const assetSet of publicAssetSets) {
    let filenames;
    try {
      filenames = await fs.readdir(assetSet.directory);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }

    for (const filename of filenames) {
      const filePath = path.join(assetSet.directory, filename);
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) continue;
      await migrateAsset(assetSet, filename);
    }
  }
};

main()
  .catch((error) => {
    console.error('Public upload migration failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
