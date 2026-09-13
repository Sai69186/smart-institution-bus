const express  = require('express');
const jwt      = require('jsonwebtoken');
const User     = require('../models/User');
const Student  = require('../models/Student');
const Bus      = require('../models/Bus');
const { protect, adminOnly } = require('../middleware/auth');
const { validateBody }       = require('../utils/validate');

const router = express.Router();

// ── Lightweight TTL-aware OTP store ──────────────────────────────────────────
// Stores { code, expiresAt } keyed by lowercased email.
// An in-memory Map is fine for a single-process server.
// For a multi-instance / Redis deployment, replace with ioredis.
const otpStore = new Map();

// Purge expired entries every 10 minutes so memory doesn't grow unbounded
setInterval(() => {
  const now = Date.now();
  for (const [key, val] of otpStore) {
    if (val.expiresAt < now) otpStore.delete(key);
  }
}, 10 * 60 * 1000);

const generateOTP = () => String(Math.floor(100000 + Math.random() * 900000));

// ── Nodemailer transporter ────────────────────────────────────────────────────
// In development, if SMTP_HOST is not set, falls back to console logging.
// In production set: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM
let transporter = null;
try {
  const nodemailer = require('nodemailer');
  if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
    transporter = nodemailer.createTransport({
      host:   process.env.SMTP_HOST,
      port:   parseInt(process.env.SMTP_PORT || '587'),
      secure: process.env.SMTP_PORT === '465',
      auth:   { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
    transporter.verify().catch(err => {
      console.warn('[OTP-mail] SMTP verify failed:', err.message, '— falling back to console');
      transporter = null;
    });
  } else {
    console.warn('[OTP-mail] SMTP not configured — OTPs will be logged to console only');
  }
} catch {
  console.warn('[OTP-mail] nodemailer not available — OTPs will be logged to console only');
}

const sendOTPEmail = async (email, code) => {
  if (transporter) {
    try {
      await transporter.sendMail({
        from:    process.env.SMTP_FROM || `"Campus Transit" <${process.env.SMTP_USER}>`,
        to:      email,
        subject: 'Your Campus Transit login code',
        text:    `Your one-time login code is: ${code}\n\nThis code expires in 5 minutes. Do not share it with anyone.`,
        html:    `<p>Your one-time login code is:</p>
                  <h1 style="letter-spacing:6px;color:#06b6d4">${code}</h1>
                  <p style="color:#666">This code expires in 5 minutes. Do not share it with anyone.</p>`,
      });
      return;
    } catch (err) {
      console.error('[OTP-mail] Send failed:', err.message);
    }
  }
  // Fallback — always logs in dev; also logs when SMTP fails so OTP is not lost
  console.log(`[OTP] ${email} → ${code} (expires in 5 min)`);
};

// ── POST /api/auth/request_otp ────────────────────────────────────────────────
router.post('/request_otp', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ message: 'Email is required.' });

    const user = await User.findOne({ email: email.toLowerCase() });
    // Always respond 200 to avoid leaking which emails are registered
    if (!user) return res.json({ message: 'If that email exists, an OTP has been sent.' });

    const code      = generateOTP();
    const expiresAt = Date.now() + 5 * 60 * 1000;
    otpStore.set(email.toLowerCase(), { code, expiresAt });

    await sendOTPEmail(email, code);

    res.json({
      message: 'OTP sent to your registered email.',
      // Only expose code in non-production to support demo/testing
      devCode: process.env.NODE_ENV === 'production' ? undefined : code,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── POST /api/auth/verify_otp — verify submitted OTP ────────────────────────
router.post('/verify_otp', async (req, res) => {
  try {
    const { email, code } = req.body;
    if (!email || !code) return res.status(400).json({ message: 'email and code are required.' });

    const entry = otpStore.get(email.toLowerCase());
    if (!entry)                         return res.status(400).json({ message: 'No OTP requested for this email.' });
    if (Date.now() > entry.expiresAt)  { otpStore.delete(email.toLowerCase()); return res.status(400).json({ message: 'OTP has expired. Please request a new one.' }); }
    if (entry.code !== String(code))    return res.status(400).json({ message: 'Invalid OTP code.' });

    // OTP valid — delete it so it can't be reused
    otpStore.delete(email.toLowerCase());
    res.json({ message: 'OTP verified.', verified: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── Generate JWT — now includes institutionId ────────────────────────────────
const generateToken = (user) =>
  jwt.sign(
    { id: user._id, role: user.role, institutionId: user.institutionId },
    process.env.JWT_SECRET,
    { expiresIn: '7d' }
  );

// ── POST /api/auth/refresh — exchange a still-valid token for a fresh one ────
// Client calls this when the token is within 24h of expiry.
// Returns a new 7-day token so the user is never interrupted mid-session.
router.post('/refresh', protect, async (req, res) => {
  try {
    const token = generateToken(req.user);
    res.json({ token });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── POST /api/auth/register ───────────────────────────────────────────────────
router.post('/register', validateBody(({ name, email, password, phone }) => [
  { field: 'name',     value: name,     required: true, minLen: 2,  maxLen: 80  },
  { field: 'email',    value: email,    required: true, email: true             },
  { field: 'password', value: password, required: true, minLen: 6,  maxLen: 128 },
  { field: 'phone',    value: phone,    phone: true                             },
]), async (req, res) => {
  try {
    const { name, email, password, phone, role, dept, year, boardingStop, institutionId } = req.body;

    if (!name || !email || !password)
      return res.status(400).json({ message: 'Name, email and password are required.' });

    // Only student and driver can self-register.
    // 'admin' / 'institution_admin' / 'super_admin' must be created by a higher-privilege user.
    const safeRole = ['student', 'driver'].includes(role) ? role : 'student';

    // Both students and drivers must belong to an active institution
    if (!institutionId)
      return res.status(400).json({ message: 'Please select your institution.' });

    const Institution = require('../models/Institution');
    const institution = await Institution.findById(institutionId).select('status name');
    if (!institution)
      return res.status(400).json({ message: 'Institution not found. Please select a valid institution.' });
    if (institution.status !== 'active')
      return res.status(400).json({ message: `"${institution.name}" is not currently accepting registrations.` });

    const existing = await User.findOne({ email: email.toLowerCase() });
    if (existing)
      return res.status(409).json({ message: 'Email is already registered.' });

    const user = await User.create({
      name,
      email,
      password,
      phone:         phone         || '',
      role:          safeRole,
      institutionId: institutionId || null,
    });

    // ── Auto-create Student transit profile when role is student ──────────────
    if (user.role === 'student') {
      // institutionId already validated above — this is a safety fallback only
      if (!institutionId) {
        await User.findByIdAndDelete(user._id);
        return res.status(400).json({ message: 'Institution is required for student registration.' });
      }

      // Race-safe studentId: keep retrying with a random suffix until unique
      let student = null;
      let attempts = 0;
      while (!student && attempts < 5) {
        try {
          const count     = await Student.countDocuments({ institutionId });
          const suffix    = attempts === 0 ? count + 1 : count + 1 + Math.floor(Math.random() * 100);
          const studentId = `STU${String(suffix).padStart(3, '0')}`;

          student = await Student.create({
            institutionId,
            studentId,
            name:        user.name,
            email:       user.email,
            phone:       phone || '',
            department:  dept  || 'Not specified',
            year:        year  || '1st Year',
            pickupPoint: boardingStop || '',
          });
        } catch (profileErr) {
          // E11000 duplicate key — retry with a different ID
          if (profileErr.code === 11000) { attempts++; continue; }
          // Any other error: roll back and report
          await User.findByIdAndDelete(user._id);
          return res.status(500).json({ message: 'Could not create student profile: ' + profileErr.message });
        }
      }

      if (!student) {
        await User.findByIdAndDelete(user._id);
        return res.status(500).json({ message: 'Could not generate a unique student ID. Please try again.' });
      }

      user.studentId = student.studentId;
      await user.save();
    }

    const token = generateToken(user);
    res.status(201).json({
      token,
      user: {
        id:            user._id,
        name:          user.name,
        email:         user.email,
        phone:         user.phone,
        role:          user.role,
        studentId:     user.studentId,
        busId:         user.busId,
        institutionId: user.institutionId,
        mustChangePassword: user.mustChangePassword,
      },
    });
  } catch (err) {
    console.error('Register error:', err.message);
    res.status(500).json({ message: 'Server error during registration.' });
  }
});

// ── POST /api/auth/login ──────────────────────────────────────────────────────
router.post('/login', validateBody(({ email, password }) => [
  { field: 'email',    value: email,    required: true, email: true },
  { field: 'password', value: password, required: true, minLen: 1   },
]), async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password)
      return res.status(400).json({ message: 'Email and password are required.' });

    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user)
      return res.status(401).json({ message: 'Invalid email or password.' });

    const isMatch = await user.matchPassword(password);
    if (!isMatch)
      return res.status(401).json({ message: 'Invalid email or password.' });

    // Resolve driver's bus number
    let busNumber = null;
    if (user.role === 'driver') {
      const bus = await Bus.findOne({ driverId: user._id }).select('busNumber');
      busNumber = bus?.busNumber || null;
    }

    const token = generateToken(user);
    res.json({
      token,
      user: {
        id:            user._id,
        name:          user.name,
        email:         user.email,
        phone:         user.phone,
        role:          user.role,
        studentId:     user.studentId,
        busId:         user.busId,
        busNumber,
        institutionId: user.institutionId,
        mustChangePassword: user.mustChangePassword,
      },
    });
  } catch (err) {
    console.error('Login error:', err.message);
    res.status(500).json({ message: 'Server error during login.' });
  }
});

// ── GET /api/auth/me ──────────────────────────────────────────────────────────
router.get('/me', protect, async (req, res) => {
  try {
    let busNumber = null;
    if (req.user.role === 'driver') {
      const bus = await Bus.findOne({ driverId: req.user._id }).select('busNumber');
      busNumber = bus?.busNumber || null;
    }
    res.json({
      id:            req.user._id,
      name:          req.user.name,
      email:         req.user.email,
      phone:         req.user.phone,
      role:          req.user.role,
      studentId:     req.user.studentId,
      busId:         req.user.busId,
      busNumber,
      institutionId: req.user.institutionId,
      mustChangePassword: req.user.mustChangePassword,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── GET /api/auth/drivers — admin: drivers scoped to institution ──────────────
router.get('/drivers', protect, adminOnly, async (req, res) => {
  try {
    const filter = { role: 'driver' };
    // institution_admin sees only their own institution's drivers
    if (req.user.role !== 'super_admin' && req.user.institutionId) {
      filter.institutionId = req.user.institutionId;
    }
    const drivers = await User.find(filter).select('_id name email phone busId institutionId');
    res.json(drivers);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/auth/update_profile ──────────────────────────────────────────────
router.put('/update_profile', protect, async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ message: 'User not found.' });

    const { name, email, phone, password } = req.body;
    if (name)                        user.name  = name;
    if (email)                       user.email = email.toLowerCase();
    if (phone)                       user.phone = phone;
    if (password && password.length >= 6) {
      user.password = password;
      user.mustChangePassword = false;  // cleared on first manual change
    }

    await user.save();
    res.json({
      user: {
        id:            user._id,
        name:          user.name,
        email:         user.email,
        phone:         user.phone,
        role:          user.role,
        studentId:     user.studentId,
        busId:         user.busId,
        institutionId: user.institutionId,
        mustChangePassword: user.mustChangePassword,
      },
    });
  } catch (err) {
    console.error('Update profile error:', err.message);
    res.status(500).json({ message: 'Server error during profile update.' });
  }
});

// ── POST /api/auth/change_password ────────────────────────────────────────────
router.post('/change_password', protect, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword)
      return res.status(400).json({ message: 'currentPassword and newPassword are required.' });
    if (newPassword.length < 6)
      return res.status(400).json({ message: 'New password must be at least 6 characters.' });

    const user = await User.findById(req.user._id);
    const ok   = await user.matchPassword(currentPassword);
    if (!ok)
      return res.status(401).json({ message: 'Current password is incorrect.' });

    user.password = newPassword;
    user.mustChangePassword = false;
    await user.save();

    res.json({ message: 'Password updated successfully.' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
