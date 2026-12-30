/**
 * institutions.js
 * Super-admin manages institutions; institution_admin views their own.
 *
 * POST   /api/institutions                     — super_admin: create institution + its first admin
 * GET    /api/institutions                     — super_admin: list all
 * GET    /api/institutions/:id                 — super_admin OR own institution_admin
 * PUT    /api/institutions/:id                 — super_admin OR own institution_admin
 * DELETE /api/institutions/:id                 — super_admin only
 * PUT    /api/institutions/:id/status          — super_admin: activate/suspend
 * GET    /api/institutions/:id/stats           — aggregated stats for one institution
 */

const express     = require('express');
const bcrypt      = require('bcryptjs');
const Institution = require('../models/Institution');
const User        = require('../models/User');
const Bus         = require('../models/Bus');
const Student     = require('../models/Student');
const Attendance  = require('../models/Attendance');
const {
  protect,
  superAdminOnly,
  blockCrossInstitution,
} = require('../middleware/auth');

const router = express.Router();

const validateCampusCoords = (lat, lng) => {
  if (lat === null || lat === undefined || lng === null || lng === undefined || lat === '' || lng === '') return null;
  const la = parseFloat(lat);
  const ln = parseFloat(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return 'Campus latitude and longitude must be valid numbers.';
  if (la < -90 || la > 90 || ln < -180 || ln > 180) return 'Campus coordinates are out of range.';
  // Guard against clearly erroneous ocean/placeholder coords like (4, -36) or (15, 10)
  if (Math.abs(la) < 0.01 && Math.abs(ln) < 0.01) return 'Campus coordinates cannot be (0, 0).';
  if (la >= 6 && la <= 38 && ln < 68) {
    return `Coordinates (${la}, ${ln}) look outside India/South Asia. Please verify using the address picker.`;
  }
  return null;
};

// ── POST /api/institutions ────────────────────────────────────────────────────
// Creates institution + first institution_admin account in one transaction.
// Body: { name, address, city, state, contactEmail, contactPhone, campusLat, campusLng, campusName,
//         adminName, adminEmail, adminPassword }
router.post('/', protect, superAdminOnly, async (req, res) => {
  try {
    const {
      name, address = '', city = '', state = '', contactEmail = '',
      contactPhone = '', campusLat = null, campusLng = null,
      campusName = 'Main Campus',
      adminName, adminEmail, adminPassword,
    } = req.body;

    if (!name || !adminName || !adminEmail || !adminPassword) {
      return res.status(400).json({
        message: 'name, adminName, adminEmail, adminPassword are required.',
      });
    }

    const coordErr = validateCampusCoords(campusLat, campusLng);
    if (coordErr) return res.status(400).json({ message: coordErr });

    // Check email not already taken
    const emailTaken = await User.findOne({ email: adminEmail.toLowerCase() });
    if (emailTaken) {
      return res.status(409).json({ message: 'Admin email is already registered.' });
    }

    // 1. Create institution
    const institution = await Institution.create({
      name, address, city, state, contactEmail, contactPhone,
      campusLat, campusLng, campusName,
      createdBy: req.user._id,
      status: 'active',
    });

    // 2. Create institution_admin user
    const admin = await User.create({
      name:          adminName,
      email:         adminEmail.toLowerCase(),
      password:      adminPassword,
      role:          'institution_admin',
      institutionId: institution._id,
      mustChangePassword: true,
    });

    // Update createdBy now that admin exists
    institution.createdBy = req.user._id;
    await institution.save();

    return res.status(201).json({
      institution,
      admin: {
        id:    admin._id,
        name:  admin.name,
        email: admin.email,
        role:  admin.role,
      },
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── GET /api/institutions/public — no auth, for signup dropdown ──────────────
router.get('/public', async (req, res) => {
  try {
    const institutions = await Institution.find({ status: 'active' })
      .select('_id name city state contactEmail')
      .sort({ name: 1 });
    res.json(institutions);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── GET /api/institutions ─────────────────────────────────────────────────────
router.get('/', protect, superAdminOnly, async (req, res) => {
  try {
    const institutions = await Institution.find().sort({ createdAt: -1 });

    // Attach bus + student counts
    const withStats = await Promise.all(
      institutions.map(async (inst) => {
        const [busCount, studentCount, adminCount] = await Promise.all([
          Bus.countDocuments({ institutionId: inst._id }),
          Student.countDocuments({ institutionId: inst._id }),
          User.countDocuments({ institutionId: inst._id, role: 'institution_admin' }),
        ]);
        return { ...inst.toObject(), busCount, studentCount, adminCount };
      })
    );

    res.json(withStats);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── GET /api/institutions/:id ─────────────────────────────────────────────────
router.get('/:id', protect, blockCrossInstitution, async (req, res) => {
  try {
    const institution = await Institution.findById(req.params.id);
    if (!institution) return res.status(404).json({ message: 'Institution not found.' });

    // institution_admin can only view their own
    if (
      req.user.role === 'institution_admin' &&
      req.user.institutionId?.toString() !== req.params.id
    ) {
      return res.status(403).json({ message: 'Access denied.' });
    }

    const [busCount, studentCount] = await Promise.all([
      Bus.countDocuments({ institutionId: institution._id }),
      Student.countDocuments({ institutionId: institution._id }),
    ]);

    res.json({ ...institution.toObject(), busCount, studentCount });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/institutions/:id ─────────────────────────────────────────────────
router.put('/:id', protect, blockCrossInstitution, async (req, res) => {
  try {
    // institution_admin can only edit their own
    if (
      req.user.role === 'institution_admin' &&
      req.user.institutionId?.toString() !== req.params.id
    ) {
      return res.status(403).json({ message: 'Access denied.' });
    }

    const allowed = ['name', 'address', 'city', 'state', 'contactEmail',
                     'contactPhone', 'campusLat', 'campusLng', 'campusName', 'logoUrl'];
    const updates = {};
    for (const k of allowed) {
      if (req.body[k] !== undefined) updates[k] = req.body[k];
    }
    if (updates.campusLat !== undefined || updates.campusLng !== undefined) {
      const coordErr = validateCampusCoords(updates.campusLat, updates.campusLng);
      if (coordErr) return res.status(400).json({ message: coordErr });
    }

    const institution = await Institution.findByIdAndUpdate(
      req.params.id,
      { $set: updates },
      { returnDocument: 'after', runValidators: true }
    );
    if (!institution) return res.status(404).json({ message: 'Institution not found.' });
    res.json(institution);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── DELETE /api/institutions/:id ──────────────────────────────────────────────
router.delete('/:id', protect, superAdminOnly, async (req, res) => {
  try {
    const institution = await Institution.findByIdAndDelete(req.params.id);
    if (!institution) return res.status(404).json({ message: 'Institution not found.' });
    res.json({ message: `Institution "${institution.name}" deleted.` });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/institutions/:id/status ─────────────────────────────────────────
router.put('/:id/status', protect, superAdminOnly, async (req, res) => {
  try {
    const { status } = req.body;
    if (!['active', 'inactive', 'suspended'].includes(status)) {
      return res.status(400).json({ message: 'status must be active, inactive, or suspended.' });
    }
    const institution = await Institution.findByIdAndUpdate(
      req.params.id,
      { $set: { status } },
      { returnDocument: 'after' }
    );
    if (!institution) return res.status(404).json({ message: 'Institution not found.' });
    res.json(institution);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── GET /api/institutions/:id/stats ──────────────────────────────────────────
router.get('/:id/stats', protect, blockCrossInstitution, async (req, res) => {
  try {
    const id = req.params.id;
    const today = new Date().toISOString().split('T')[0];

    const [
      buses,
      studentCount,
      driverUsers,
      adminCount,
      boardedCount,
      absentCount,
    ] = await Promise.all([
      Bus.find({ institutionId: id }).select('busNumber driverId driverName route capacity occupied status speed nextStop etaToNextStop remainingStops fuel driverRiskScore').lean(),
      Student.countDocuments({ institutionId: id }),
      User.find({ institutionId: id, role: 'driver' }).select('_id name email phone busId').lean(),
      User.countDocuments({ institutionId: id, role: 'institution_admin' }),
      Attendance.countDocuments({ institutionId: id, date: today, status: 'Boarded' }),
      Attendance.countDocuments({ institutionId: id, date: today, status: 'Absent' }),
    ]);

    const busCount = buses.length;
    const activeBuses = buses.filter(b => b.status === 'On Route' || (b.speed && b.speed > 0)).length;
    const standbyBuses = buses.filter(b => b.status === 'Standby').length;
    const delayedBuses = buses.filter(b => b.status === 'Delayed').length;
    const emergencyBuses = buses.filter(b => b.status === 'Emergency' || b.status === 'Towed').length;

    let totalCapacity = 0;
    let totalOccupied = 0;
    buses.forEach(b => {
      totalCapacity += (b.capacity || 50);
      totalOccupied += (b.occupied || 0);
    });

    const driverCount = driverUsers.length;
    const assignedDrivers = driverUsers.filter(d => d.busId).length;
    const unassignedDrivers = driverCount - assignedDrivers;

    const occupancyRate = totalCapacity > 0 ? Math.round((totalOccupied / totalCapacity) * 100) : 0;
    const boardingAttendanceRate = studentCount > 0 ? Math.round((boardedCount / studentCount) * 100) : 0;

    res.json({
      institutionId: id,
      busCount,
      activeBuses,
      standbyBuses,
      delayedBuses,
      emergencyBuses,
      studentCount,
      driverCount,
      assignedDrivers,
      unassignedDrivers,
      adminCount,
      totalCapacity,
      totalOccupied,
      occupancyRate,
      boardedToday: boardedCount,
      absentToday: absentCount,
      boardingAttendanceRate,
      liveFleet: buses,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── GET /api/institutions/:id/admins ─────────────────────────────────────────
router.get('/:id/admins', protect, superAdminOnly, async (req, res) => {
  try {
    const admins = await User.find({
      institutionId: req.params.id,
      role: 'institution_admin',
    }).select('-password');
    res.json(admins);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── POST /api/institutions/:id/admins — add another institution admin ─────────
router.post('/:id/admins', protect, superAdminOnly, async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ message: 'name, email, password required.' });
    }
    const exists = await User.findOne({ email: email.toLowerCase() });
    if (exists) return res.status(409).json({ message: 'Email already registered.' });

    const admin = await User.create({
      name, email: email.toLowerCase(), password,
      role: 'institution_admin',
      institutionId: req.params.id,
      mustChangePassword: true,
    });
    res.status(201).json({
      id: admin._id, name: admin.name, email: admin.email, role: admin.role,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/institutions/me/academic-period ──────────────────────────────────
// Institution admin sets the academic calendar period for their institution.
// Only institution_admin (and super_admin) can change this.
// All other roles (admin, driver, student) can only read it.
router.put('/me/academic-period', protect, async (req, res) => {
  try {
    const allowed = ['institution_admin', 'super_admin'];
    if (!allowed.includes(req.user.role)) {
      return res.status(403).json({
        message: 'Only the institution administrator can change the academic calendar.',
      });
    }

    const { academicPeriod } = req.body;
    const valid = ['Regular Semester', 'Exam Week', 'Holidays'];
    if (!valid.includes(academicPeriod)) {
      return res.status(400).json({ message: `academicPeriod must be one of: ${valid.join(', ')}` });
    }

    const institutionId = req.user.institutionId;
    if (!institutionId) {
      return res.status(400).json({ message: 'No institution linked to your account.' });
    }

    const updated = await Institution.findByIdAndUpdate(
      institutionId,
      {
        $set: {
          academicPeriod,
          academicPeriodUpdatedAt: new Date(),
          academicPeriodUpdatedBy: req.user._id,
        },
      },
      { returnDocument: 'after' }
    );
    if (!updated) return res.status(404).json({ message: 'Institution not found.' });

    // Broadcast to all users in this institution so every open session updates immediately
    const io = req.app.get('io');
    if (io) {
      io.to(`institution:${institutionId}`).emit('institution:academic_period_updated', {
        institutionId: institutionId.toString(),
        academicPeriod,
        updatedBy: req.user.name,
        updatedAt: new Date().toISOString(),
      });
    }

    res.json({
      message:        `Academic period updated to "${academicPeriod}".`,
      academicPeriod,
      institution:    updated,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ==============================================================================
// ── 🤖 SUPER ADMIN AI AUTOMATION & COPILOT ENDPOINTS ──────────────────────────
// ==============================================================================

const superAdminAiService = require('../services/transit/superAdminAiService');

// ── POST /api/institutions/ai/parse ───────────────────────────────────────────
// Extracts structured institution data from free-form natural language prompt
router.post('/ai/parse', protect, superAdminOnly, async (req, res) => {
  try {
    const { prompt } = req.body;
    if (!prompt || typeof prompt !== 'string') {
      return res.status(400).json({ message: 'Prompt text is required.' });
    }

    const parsed = await superAdminAiService.parseInstitutionPrompt(prompt);
    res.json({ success: true, data: parsed });
  } catch (err) {
    res.status(500).json({ message: 'AI parsing failed.', error: err.message });
  }
});

// ── POST /api/institutions/ai/batch-parse ─────────────────────────────────────
// Extracts multiple institution setups from pasted bulk text/table
router.post('/ai/batch-parse', protect, superAdminOnly, async (req, res) => {
  try {
    const { rawText } = req.body;
    if (!rawText || typeof rawText !== 'string') {
      return res.status(400).json({ message: 'rawText is required for batch parsing.' });
    }

    const institutions = await superAdminAiService.parseBatchInstitutions(rawText);
    res.json({ success: true, institutions });
  } catch (err) {
    res.status(500).json({ message: 'Batch AI parsing failed.', error: err.message });
  }
});

// ── POST /api/institutions/ai/auto-provision ──────────────────────────────────
// Automatically provisions Institution + Admin + Starter Fleet & Drivers
router.post('/ai/auto-provision', protect, superAdminOnly, async (req, res) => {
  try {
    const {
      name, address = '', city = '', state = '', contactEmail = '',
      contactPhone = '', campusLat = 16.2334, campusLng = 80.5507,
      campusName = 'Main Campus',
      adminName, adminEmail, adminPassword,
      provisionStarterFleet = true,
      starterFleetCount = 3,
      starterRoutes = [],
    } = req.body;

    if (!name || !adminName || !adminEmail || !adminPassword) {
      return res.status(400).json({ message: 'name, adminName, adminEmail, adminPassword are required.' });
    }

    const autoCoordErr = validateCampusCoords(campusLat, campusLng);
    if (autoCoordErr) return res.status(400).json({ message: autoCoordErr });

    // Check admin email uniqueness
    const emailTaken = await User.findOne({ email: adminEmail.toLowerCase() });
    if (emailTaken) {
      return res.status(409).json({ message: `Admin email "${adminEmail}" is already registered.` });
    }

    // 1. Create Institution
    const institution = await Institution.create({
      name,
      address,
      city,
      state,
      contactEmail,
      contactPhone,
      campusLat: parseFloat(campusLat) || null,
      campusLng: parseFloat(campusLng) || null,
      campusName,
      createdBy: req.user._id,
      status: 'active',
    });

    // 2. Create Institution Admin User
    const admin = await User.create({
      name: adminName,
      email: adminEmail.toLowerCase(),
      password: adminPassword,
      role: 'institution_admin',
      institutionId: institution._id,
      mustChangePassword: true,
    });

    // 3. Auto-provision Starter Fleet & Drivers if enabled
    const createdBuses = [];
    const createdDrivers = [];

    if (provisionStarterFleet) {
      const fleetSize = Math.max(1, Math.min(10, parseInt(starterFleetCount, 10) || 3));
      const shortCode = (name.replace(/[^a-zA-Z]/g, '').slice(0, 4).toUpperCase() || 'BUS');
      const slug = name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);

      for (let i = 1; i <= fleetSize; i++) {
        const busNum = `${shortCode}-${String(i).padStart(2, '0')}`;
        const driverEmail = `driver${i}.${slug}@campus.bus.internal`;
        const driverPass = `Driver@${new Date().getFullYear()}!`;

        // Check if driver email exists or make unique
        let existingDriver = await User.findOne({ email: driverEmail });
        let driverUser;
        if (!existingDriver) {
          driverUser = await User.create({
            name: `Driver ${i} (${shortCode})`,
            email: driverEmail,
            password: driverPass,
            role: 'driver',
            institutionId: institution._id,
            phone: `+91 90000000${String(i).padStart(2, '0')}`,
          });
          createdDrivers.push({
            name: driverUser.name,
            email: driverUser.email,
            password: driverPass,
            role: 'driver',
          });
        } else {
          driverUser = existingDriver;
        }

        // Generate sample route stops
        const routeData = starterRoutes && starterRoutes[i - 1] ? starterRoutes[i - 1] : null;
        const routeName = routeData?.routeName || `Route ${i} — ${city || 'City'} to ${campusName}`;
        const stops = routeData?.stops && routeData.stops.length > 0
          ? routeData.stops
          : [`${city || 'City'} Central Hub`, `Junction ${i}`, `Sub-Station ${i}`, `${campusName} Main Gate`];

        // Create Bus
        const bus = await Bus.create({
          institutionId: institution._id,
          busNumber: busNum,
          route: routeName,
          capacity: 50,
          occupied: 0,
          driverId: driverUser._id,
          driverName: driverUser.name,
          gpsLat: (parseFloat(campusLat) || 16.23) + (i * 0.008),
          gpsLng: (parseFloat(campusLng) || 80.55) + (i * 0.008),
          status: 'Standby',
          speed: 0,
          fuel: 100,
          stopSequence: stops,
          startingPoint: stops[0],
          nextStop: stops[1] || stops[0],
        });

        // Link driver back to bus
        driverUser.busId = bus._id;
        await driverUser.save();

        createdBuses.push({
          busNumber: bus.busNumber,
          route: bus.route,
          driverName: bus.driverName,
          capacity: bus.capacity,
          stopsCount: stops.length,
        });
      }
    }

    res.status(201).json({
      success: true,
      message: `Institution "${institution.name}" auto-provisioned successfully.`,
      institution,
      admin: {
        id: admin._id,
        name: admin.name,
        email: admin.email,
        temporaryPassword: adminPassword,
        role: admin.role,
      },
      starterFleet: {
        totalBuses: createdBuses.length,
        buses: createdBuses,
        drivers: createdDrivers,
      },
    });
  } catch (err) {
    console.error('[ai/auto-provision] Error:', err);
    res.status(500).json({ message: 'Auto-provisioning failed.', error: err.message });
  }
});

// ── POST /api/institutions/ai/copilot ─────────────────────────────────────────
// Autonomous Super Admin copilot assistant for audit, analytics, and instant actions
router.post('/ai/copilot', protect, superAdminOnly, async (req, res) => {
  try {
    const { message, history = [] } = req.body;
    if (!message || typeof message !== 'string') {
      return res.status(400).json({ message: 'Message is required.' });
    }

    // Build platform live snapshot
    const institutions = await Institution.find().lean();
    const instWithCounts = await Promise.all(
      institutions.map(async (inst) => {
        const [busCount, studentCount] = await Promise.all([
          Bus.countDocuments({ institutionId: inst._id }),
          Student.countDocuments({ institutionId: inst._id }),
        ]);
        return {
          name: inst.name,
          city: inst.city,
          status: inst.status,
          busCount,
          studentCount,
        };
      })
    );

    const totalInstitutions = institutions.length;
    const activeCount = institutions.filter(i => i.status === 'active').length;
    const inactiveCount = institutions.filter(i => i.status === 'inactive').length;
    const suspendedCount = institutions.filter(i => i.status === 'suspended').length;
    const totalBuses = instWithCounts.reduce((sum, i) => sum + (i.busCount || 0), 0);
    const totalStudents = instWithCounts.reduce((sum, i) => sum + (i.studentCount || 0), 0);
    const zeroFleetCount = instWithCounts.filter(i => i.busCount === 0).length;

    const platformSummary = {
      totalInstitutions,
      activeCount,
      inactiveCount,
      suspendedCount,
      totalBuses,
      totalStudents,
      zeroFleetCount,
      institutionList: instWithCounts.slice(0, 15),
    };

    const copilotResult = await superAdminAiService.processCopilotQuery({
      message,
      history,
      platformSummary,
    });

    res.json({
      success: true,
      reply: copilotResult.reply,
      meta: {
        provider: copilotResult.provider,
        latencyMs: copilotResult.latencyMs,
      },
    });
  } catch (err) {
    res.status(500).json({ message: 'Copilot query failed.', error: err.message });
  }
});

module.exports = router;

