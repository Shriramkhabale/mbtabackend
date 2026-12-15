const mongoose = require('mongoose');

const holidayPackageSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    category: {
      type: String,
      enum: ['Umrah', 'Hajj', 'International Tours', 'Domestic Tours'],
      required: true,
    },
    destination: { type: String, required: true, trim: true },
    duration: { type: String, required: true, trim: true },
    description: { type: String, default: '', trim: true },
    itinerary: [
      {
        day: { type: Number, required: true },
        title: { type: String, default: '', trim: true },
        details: { type: String, default: '', trim: true },
      },
    ],
    inclusions: [{ type: String, trim: true }],
    exclusions: [{ type: String, trim: true }],
    terms: { type: String, default: '', trim: true },
    price: { type: Number, default: 0, min: 0 },
    priceOnRequest: { type: Boolean, default: false },
    availability: { type: String, default: 'Available', trim: true },
    coverImage: { type: String, default: '' },
    galleryImages: [{ type: String }],
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('HolidayPackage', holidayPackageSchema);
