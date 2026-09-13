const mongoose = require('mongoose');

/**
 * RiskEvent — records every safety risk triggered during live bus operation.
 *
 * Risk types:
 *   overspeed        — bus exceeded the configured speed limit
 *   harsh_braking    — large negative speed delta between two GPS pushes
 *   prolonged_speed  — sustained overspeed for >60 s
 *   suspension       — automatic driver suspension record
 *   reinstatement    — admin reinstated a suspended driver
 *
 * Risk score (0–100):
 *   Each event carries a score that contributes to the driver's rolling
 *   risk total. The GPS route accumulates the score and triggers
 *   automatic suspension when the threshold is crossed.
 */
const RiskEventSchema = new mongoose.Schema({
  institutionId: {
    type:  mongoose.Schema.Types.ObjectId,
    ref:   'Institution',
    index: true,
    default: null,
  },
  busId: {
    type:    mongoose.Schema.Types.ObjectId,
    ref:     'Bus',
    default: null,
  },
  busNumber:  { type: String, required: true },
  driverId:   { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  driverName: { type: String, default: '' },

  // What happened
  type: {
    type: String,
    enum: ['overspeed', 'harsh_braking', 'prolonged_speed', 'suspension', 'reinstatement'],
    required: true,
  },

  // Human-readable description
  description: { type: String, default: '' },

  // Measured values at the time of the event
  speedKmh:    { type: Number, default: null }, // actual speed reported
  limitKmh:    { type: Number, default: null }, // configured limit at that moment
  excessKmh:   { type: Number, default: null }, // speedKmh - limitKmh

  // GPS position at event time
  lat: { type: Number, default: null },
  lng: { type: Number, default: null },

  // Risk score contribution of this single event (0–100)
  riskScore: { type: Number, default: 0 },

  // Cumulative driver risk score at the moment this event was recorded (0–100)
  cumulativeScore: { type: Number, default: 0 },

  // Admin action details (for suspension / reinstatement types)
  actionBy:   { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  actionNote: { type: String, default: '' },

  // Was this event acknowledged by admin?
  acknowledged: { type: Boolean, default: false },
  acknowledgedAt: { type: Date, default: null },
  acknowledgedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });

// Hot-path: admin dashboard queries active events per institution
RiskEventSchema.index({ institutionId: 1, createdAt: -1 });
RiskEventSchema.index({ driverId: 1, createdAt: -1 });
RiskEventSchema.index({ busNumber: 1, type: 1, createdAt: -1 });

module.exports = mongoose.model('RiskEvent', RiskEventSchema);
