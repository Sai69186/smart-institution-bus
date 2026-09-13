const express      = require('express');
const Notification = require('../models/Notification');
const { protect, adminOnly, tenantScope } = require('../middleware/auth');

const router = express.Router();

// ── Helper: create a notification record + push via Socket.io ─────────────────
//
// Routing rules:
//   recipientId set       → personal room only  (user:{id})
//   recipientRole=student → role room            (role:student:{institutionId})
//   recipientRole=driver  → role room            (role:driver:{institutionId})
//   recipientRole=admin / institution_admin / admin_roles
//                         → admin room           (role:admin:{institutionId})
//   recipientRole=all     → full institution room (institution:{institutionId})
//
// This means students NEVER receive admin/driver broadcasts, and drivers NEVER
// receive student-targeted broadcasts, unless they are the explicit recipientId.
const createNotification = async ({
  institutionId  = null,
  recipientId    = null,
  recipientRole  = 'all',
  message,
  type           = 'info',
  relatedBus     = '',
  relatedStudent = '',
  createdBy      = null,
  io             = null,
}) => {
  const notif = await Notification.create({
    institutionId, recipientId, recipientRole, message, type,
    relatedBus, relatedStudent, createdBy,
  });

  if (io && institutionId) {
    const payload = {
      _id:            notif._id,
      message:        notif.message,
      type:           notif.type,
      relatedBus:     notif.relatedBus,
      relatedStudent: notif.relatedStudent,
      createdAt:      notif.createdAt,
      isRead:         false,
    };

    const instId = institutionId.toString();

    if (recipientId) {
      // Personal — exact user only
      io.to(`user:${recipientId}`).emit('notification:new', payload);
    } else if (recipientRole === 'student') {
      // All students of this institution
      io.to(`role:student:${instId}`).emit('notification:new', payload);
    } else if (recipientRole === 'driver') {
      // All drivers of this institution
      io.to(`role:driver:${instId}`).emit('notification:new', payload);
    } else if (['admin', 'institution_admin', 'admin_roles'].includes(recipientRole)) {
      // Admin-level audience — both admin and institution_admin rooms
      io.to(`role:admin:${instId}`).emit('notification:new', payload);
    } else {
      // 'all' — institution-wide announcement (system / academic calendar)
      io.to(`institution:${instId}`).emit('notification:new', payload);
    }
  }

  return notif;
};

module.exports.createNotification = createNotification;

// ── GET /api/notifications/me ─────────────────────────────────────────────────
// Role-scoped fetch:
//   student          → personal + recipientRole='student'
//   driver           → personal + recipientRole='driver'
//   admin / inst_admin / super_admin → personal + all operational roles + 'all'
router.get('/me', protect, async (req, res) => {
  try {
    const limit  = Math.min(parseInt(req.query.limit) || 20, 50);
    const skip   = parseInt(req.query.skip) || 0;
    const unread = req.query.unread === 'true';

    if (!req.user.institutionId && req.user.role !== 'super_admin') {
      return res.json({ notifications: [], total: 0, unreadCount: 0 });
    }

    // Institution scope — every user is locked to their own institution's data
    const instFilter = req.user.institutionId
      ? { institutionId: req.user.institutionId }
      : {};

    // Build role-based recipient filter depending on who is asking
    let roleFilter;
    const role = req.user.role;

    if (role === 'student') {
      // Students see: their personal alerts + alerts sent to all students
      roleFilter = {
        $or: [
          { recipientId: req.user._id },
          { recipientRole: 'student' },
        ],
      };
    } else if (role === 'driver') {
      // Drivers see: their personal alerts + alerts sent to all drivers
      roleFilter = {
        $or: [
          { recipientId: req.user._id },
          { recipientRole: 'driver' },
        ],
      };
    } else {
      // Admin / institution_admin / super_admin see everything:
      // personal + admin-targeted + driver operational + student alerts +
      // institution-wide + admin_roles
      roleFilter = {
        $or: [
          { recipientId: req.user._id },
          { recipientRole: 'admin' },
          { recipientRole: 'institution_admin' },
          { recipientRole: 'admin_roles' },
          { recipientRole: 'driver' },
          { recipientRole: 'student' },
          { recipientRole: 'all' },
        ],
      };
    }

    const filter = {
      ...instFilter,
      ...roleFilter,
      ...(unread ? { isRead: false } : {}),
    };

    const [notifications, total, unreadCount] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Notification.countDocuments(filter),
      Notification.countDocuments({ ...filter, isRead: false }),
    ]);

    res.json({ notifications, total, unreadCount });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/notifications/:id/read ──────────────────────────────────────────
router.put('/:id/read', protect, async (req, res) => {
  try {
    const notification = await Notification.findByIdAndUpdate(
      req.params.id,
      { $set: { isRead: true } },
      { returnDocument: 'after' }
    );
    if (!notification) return res.status(404).json({ message: 'Notification not found.' });
    res.json({ notification });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/notifications/read_all ──────────────────────────────────────────
router.put('/read_all', protect, async (req, res) => {
  try {
    const instFilter = req.user.institutionId
      ? { institutionId: req.user.institutionId }
      : {};

    const role = req.user.role;
    let roleFilter;
    if (role === 'student') {
      roleFilter = { $or: [{ recipientId: req.user._id }, { recipientRole: 'student' }] };
    } else if (role === 'driver') {
      roleFilter = { $or: [{ recipientId: req.user._id }, { recipientRole: 'driver' }] };
    } else {
      roleFilter = {
        $or: [
          { recipientId: req.user._id },
          { recipientRole: { $in: ['admin', 'institution_admin', 'admin_roles', 'driver', 'student', 'all'] } },
        ],
      };
    }

    await Notification.updateMany(
      { ...instFilter, ...roleFilter, isRead: false },
      { $set: { isRead: true } }
    );
    res.json({ message: 'All notifications marked as read.' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── DELETE /api/notifications/:id ────────────────────────────────────────────
router.delete('/:id', protect, async (req, res) => {
  try {
    await Notification.findByIdAndDelete(req.params.id);
    res.json({ message: 'Notification dismissed.' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── POST /api/notifications/broadcast ────────────────────────────────────────
// institution_admin can broadcast to: student, driver, all
// admin can broadcast to: student, driver, all
router.post('/broadcast', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const { message, type = 'info', recipientRole = 'all', relatedBus = '', relatedStudent = '' } = req.body;
    if (!message) return res.status(400).json({ message: 'message is required.' });

    const valid = ['admin_roles', 'student', 'driver', 'all'];
    if (!valid.includes(recipientRole))
      return res.status(400).json({ message: `recipientRole must be one of: ${valid.join(', ')}` });

    const notification = await createNotification({
      institutionId: req.user.institutionId || null,
      recipientRole,
      message,
      type,
      relatedBus,
      relatedStudent,
      createdBy: req.user._id,
      io:        req.app.get('io'),
    });

    res.status(201).json({ notification });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── GET /api/notifications — admin: all notifications scoped to institution ───
router.get('/', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 30, 100);
    const skip  = parseInt(req.query.skip) || 0;

    const filter = req.institutionFilter.institutionId
      ? { institutionId: req.institutionFilter.institutionId }
      : {};

    const [notifications, total] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Notification.countDocuments(filter),
    ]);
    res.json({ notifications, total });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports.router = router;
