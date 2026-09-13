const mongoose = require('mongoose');

// One document per physical bus per institution
// Drivers register by bus number — this record is then linked to their User account
const BusSchema = new mongoose.Schema({
  institutionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
  // busNumber unique per institution, NOT globally
  busNumber:   { type: String, required: true, trim: true, uppercase: true }, // e.g. "BUS-001"
  route:       { type: String, default: '' },        // e.g. "Route A — Vadlamudi → Vignan LARA"
  capacity:    { type: Number, default: 50 },
  occupied:    { type: Number, default: 0 },

  // Assigned driver (set when driver registers / admin assigns)
  driverId:    { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  driverName:  { type: String, default: '' },

  // Live GPS position (updated by driver's device via PUT /api/buses/me/gps)
  gpsLat:      { type: Number, default: null },
  gpsLng:      { type: Number, default: null },
  gpsUpdatedAt:{ type: Date,   default: null },

  // Canvas coordinates derived from GPS for map rendering
  canvasX:     { type: Number, default: 400 },
  canvasY:     { type: Number, default: 240 },
  coordIndex:  { type: Number, default: 0 },

  speed:       { type: Number, default: 0 },         // km/h, reported by driver GPS
  fuel:        { type: Number, default: 100 },        // percentage
  status:      { type: String, enum: ['On Route', 'Delayed', 'Standby', 'Emergency', 'Towed'], default: 'Standby' },
  nextStop:    { type: String, default: '' },
  etaToNextStop: { type: Number, default: 0 },       // minutes

  // Route stop sequence (array of stop names in order)
  stopSequence: [{ type: String }],

  // Remaining stops from driver's current GPS position (geofence-computed on each GPS push)
  remainingStops: [{ type: String }],

  // Starting point — first pickup stop where bus begins its route
  startingPoint:    { type: String, default: '' },   // stop name, e.g. "Vadlamudi Bus Stand"
  startingLat:      { type: Number, default: null }, // GPS lat of starting point
  startingLng:      { type: Number, default: null }, // GPS lng of starting point

  // Driver checklist — generated from stopSequence
  driverChecklist: [{
    task: { type: String },
    done: { type: Boolean, default: false }
  }],

  // Route optimization metadata
  lastOptimizedAt:      { type: Date,   default: null },
  totalRouteDistanceKm: { type: Number, default: null }, // km, recomputed by optimizer

  // Trip lifecycle — set by GPS route on first push of the day; cleared on trip end
  tripStartedAt:  { type: Date, default: null },  // first GPS push that moved bus to 'On Route'
  tripEndedAt:    { type: Date, default: null },  // set when driver marks trip complete

  // Per-stop arrival timestamps (keyed by stop name, value = ISO Date string)
  // Updated automatically when bus GPS enters the 150m geofence of a stop.
  stopArrivedAt:  { type: Map, of: String, default: {} },

  // ── Driver safety / risk tracking ────────────────────────────────────────
  // Rolling risk score 0–100. Decays over time; auto-suspension at threshold.
  driverRiskScore:      { type: Number, default: 0, min: 0, max: 100 },
  // Set to true when driver is automatically suspended for exceeding risk threshold
  driverSuspended:      { type: Boolean, default: false },
  driverSuspendedAt:    { type: Date,    default: null },
  driverSuspendedReason:{ type: String,  default: '' },
  // Consecutive overspeed GPS pushes (resets on compliance)
  overspeedStreak:      { type: Number,  default: 0 },
  // Timestamp of last overspeed event (used for prolonged_speed detection)
  lastOverspeedAt:      { type: Date,    default: null },
}, { timestamps: true });

// busNumber unique per institution (not globally)
BusSchema.index({ institutionId: 1, busNumber: 1 }, { unique: true });

// ── Hot-path indexes ──────────────────────────────────────────────────────────
// driverId is queried on EVERY GPS push (PUT /api/buses/me/gps)
BusSchema.index({ driverId: 1 });
// status filter used in dashboard + fleet views
BusSchema.index({ institutionId: 1, status: 1 });

module.exports = mongoose.model('Bus', BusSchema);
