const mongoose = require('mongoose');

const panServiceCardSchema = new mongoose.Schema({
  cardId: { type: String, required: true, unique: true, trim: true },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  imageUrl: { type: String, default: '' }
}, { timestamps: true });

module.exports = mongoose.model('PanServiceCard', panServiceCardSchema);
