const express      = require('express');
const BoardingStop = require('../models/BoardingStop');
const Student      = require('../models/Student');
const { protect, adminOnly } = require('../middleware/auth');
const { tenantScope } = require('../middleware/auth');

const router = express.Router();

// ── GET /api/boarding-stops ───────────────────────────────────────────────────
router.get('/', async (req, res) => {
  try {
    const filter = { isActive: true };
    if (req.query.institutionId) filter.institutionId = req.query.institutionId;
    const stops = await BoardingStop.find(filter)
      .sort({ name: 1 })
      .select('name lat lng studentCount');
    res.json(stops);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ── POST /api/boarding-stops ──────────────────────────────────────────────────
router.post('/', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const { name, lat, lng } = req.body;
    const cleanName = (name || '').trim().replace(/\s+/g, ' ');
    if (!cleanName) return res.status(400).json({ message: 'Stop name is required.' });

    const institutionId = req.user.institutionId || req.body.institutionId;
    if (!institutionId) return res.status(400).json({ message: 'institutionId required.' });

    // Case-insensitive duplicate check prevents "Narasaropet" vs "narasaropet" etc.
    const exists = await BoardingStop.findOne({
      institutionId,
      name: { $regex: `^${escapeRegex(cleanName)}$`, $options: 'i' },
    });
    if (exists) return res.status(409).json({ message: `A stop named "${exists.name}" already exists.` });

    const parsedLat = lat !== undefined && lat !== '' && lat !== null ? parseFloat(lat) : null;
    const parsedLng = lng !== undefined && lng !== '' && lng !== null ? parseFloat(lng) : null;
    if ((parsedLat !== null && !Number.isFinite(parsedLat)) || (parsedLng !== null && !Number.isFinite(parsedLng))) {
      return res.status(400).json({ message: 'Latitude and longitude must be valid numbers.' });
    }

    const stop = await BoardingStop.create({
      institutionId,
      name: cleanName,
      lat:  parsedLat,
      lng:  parsedLng,
      addedBy: req.user._id,
    });
    res.status(201).json(stop);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/boarding-stops/:id — admin updates a stop ───────────────────────
router.put('/:id', protect, adminOnly, async (req, res) => {
  try {
    const { name, lat, lng, isActive } = req.body;
    const updates = {};
    if (name      !== undefined) updates.name     = name.trim();
    if (lat       !== undefined) updates.lat      = lat;
    if (lng       !== undefined) updates.lng      = lng;
    if (isActive  !== undefined) updates.isActive = isActive;

    const stop = await BoardingStop.findByIdAndUpdate(
      req.params.id,
      { $set: updates },
      { returnDocument: 'after', runValidators: true }
    );
    if (!stop) return res.status(404).json({ message: 'Stop not found.' });
    res.json(stop);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── DELETE /api/boarding-stops/:id — admin deletes a stop ────────────────────
router.delete('/:id', protect, adminOnly, async (req, res) => {
  try {
    const stop = await BoardingStop.findByIdAndDelete(req.params.id);
    if (!stop) return res.status(404).json({ message: 'Stop not found.' });
    res.json({ message: `Stop "${stop.name}" deleted.` });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── POST /api/boarding-stops/suggest — student suggests a new stop ────────────
// When student types a stop not in the list, it's saved as inactive pending admin review
// Body: { name }
router.post('/suggest', protect, async (req, res) => {
  try {
    const cleanName = (req.body.name || '').trim().replace(/\s+/g, ' ');
    if (!cleanName) return res.status(400).json({ message: 'Stop name is required.' });

    const institutionId = req.user.institutionId || req.body.institutionId;
    if (!institutionId) return res.status(400).json({ message: 'institutionId required to suggest a stop.' });

    // Case-insensitive duplicate check scoped to this institution
    const exists = await BoardingStop.findOne({
      institutionId,
      name: { $regex: `^${escapeRegex(cleanName)}$`, $options: 'i' },
    });
    if (exists) {
      return res.json({ stop: exists, existing: true });
    }

    // Create as inactive — admin must approve before it appears in the list
    const stop = await BoardingStop.create({
      institutionId,
      name:     cleanName,
      isActive: false,   // pending admin review
      addedBy:  req.user._id,
    });

    res.status(201).json({ stop, existing: false, message: 'Stop submitted for admin review.' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/boarding_stops/:id/sync_count — recalculate studentCount ─────────
router.put('/:id/sync_count', protect, adminOnly, async (req, res) => {
  try {
    const stop = await BoardingStop.findById(req.params.id);
    if (!stop) return res.status(404).json({ message: 'Stop not found.' });

    const count = await Student.countDocuments({
      institutionId: stop.institutionId,
      pickupPoint: stop.name,
    });
    stop.studentCount = count;
    await stop.save();
    res.json({ stop });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
