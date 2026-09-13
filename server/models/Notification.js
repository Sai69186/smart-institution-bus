const mongoose = require('mongoose');

const NotificationSchema = new mongoose.Schema({
  institutionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', default: null, index: true },
  // Who receives this — either a specific user or a role-group broadcast
  recipientId:   { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  recipientRole: {
    type:    String,
    // 'admin_roles' = admin + institution_admin (both see fleet/operational alerts)
    // 'student' = all students of the institution
    // 'driver'  = all drivers of the institution
    // 'all'     = institution-wide (used only for system announcements from institution_admin)
    enum:    ['admin', 'institution_admin', 'admin_roles', 'student', 'driver', 'all'],
    default: 'all',
  },

  // Content
  message: { type: String, required: true, trim: true },
  type:    {
    type:    String,
    enum:    ['info', 'warning', 'danger', 'success'],
    default: 'info',
  },

  // Read state
  isRead: { type: Boolean, default: false },

  // Optional context references
  relatedBus:     { type: String, default: '' },
  relatedStudent: { type: String, default: '' },

  // Who created it
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });

NotificationSchema.index({ recipientId: 1, createdAt: -1 });
NotificationSchema.index({ recipientRole: 1, createdAt: -1 });

// ── Hot-path indexes ──────────────────────────────────────────────────────────
// Unread count query — run on every Header render for badge count
NotificationSchema.index({ recipientId: 1, isRead: 1, createdAt: -1 });
// Institution-wide broadcast fetch
NotificationSchema.index({ institutionId: 1, recipientRole: 1, createdAt: -1 });

module.exports = mongoose.model('Notification', NotificationSchema);
