const express          = require('express');
const http             = require('http');
const { Server }       = require('socket.io');
const mongoose         = require('mongoose');
const cors             = require('cors');
const dotenv           = require('dotenv');
const helmet           = require('helmet');
const rateLimit        = require('express-rate-limit');
const seedDemoUsers    = require('./seed');

dotenv.config({ path: require('path').join(__dirname, '.env') });

// ── Startup validation ────────────────────────────────────────────────────────
const REQUIRED_ENV = ['MONGO_URI', 'JWT_SECRET'];
const missing = REQUIRED_ENV.filter(k => !process.env[k]);
if (missing.length) {
  console.error(`❌ Missing required environment variables: ${missing.join(', ')}`);
  process.exit(1);
}

// Warn in production if JWT_SECRET looks like the default dev value
if (process.env.NODE_ENV === 'production' &&
    process.env.JWT_SECRET === 'campus_transit_secret_key_2026') {
  console.error('❌ You must set a strong JWT_SECRET in production. Refusing to start.');
  process.exit(1);
}

const app    = express();
const server = http.createServer(app);   // wrap express in http.Server for Socket.io

// ── Security middleware ───────────────────────────────────────────────────────
// Helmet sets 14 security-related HTTP headers
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));

// NoSQL injection sanitizer — strips $ and . keys from parsed body/query.
// Written inline because express-mongo-sanitize@2.x mutates req.query
// which Express 5 makes read-only (throws TypeError).
const sanitizeObject = (obj) => {
  if (!obj || typeof obj !== 'object') return;
  for (const key of Object.keys(obj)) {
    if (key.startsWith('$') || key.includes('.')) {
      delete obj[key];
    } else if (typeof obj[key] === 'object') {
      sanitizeObject(obj[key]);
    }
  }
};
app.use((req, _res, next) => {
  // Only sanitize mutable objects — req.query is read-only in Express 5
  if (req.body)   sanitizeObject(req.body);
  if (req.params) sanitizeObject(req.params);
  next();
});

// ── CORS ──────────────────────────────────────────────────────────────────────
const allowedOrigins = process.env.CLIENT_URL
  ? process.env.CLIENT_URL.split(',').map(o => o.trim())
  : ['http://localhost:5173', 'http://localhost:5174', 'http://localhost:5175'];

app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json({ limit: '1mb' }));  // cap body size to prevent payload bombs

// ── Rate limiters ─────────────────────────────────────────────────────────────
// All limits are configurable via .env so production can tune without code changes
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: parseInt(process.env.AUTH_RATE_LIMIT_MAX  || '10',  10),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please try again after 15 minutes.' },
});

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: parseInt(process.env.API_RATE_LIMIT_MAX   || '300', 10),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please slow down.' },
});

const gpsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: parseInt(process.env.GPS_RATE_LIMIT_MAX   || '60',  10),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'GPS update rate exceeded.' },
});

// ── Socket.io ─────────────────────────────────────────────────────────────────
const io = new Server(server, {
  cors: { origin: allowedOrigins, methods: ['GET', 'POST'], credentials: true },
  transports: ['websocket', 'polling'],
  // Tune ping so stale sockets are detected within ~30s
  pingInterval: 10000,
  pingTimeout:  20000,
});

// Attach io to app so routes can emit events
app.set('io', io);

io.on('connection', (socket) => {
  // 1. Client joins institution room (GPS updates, SOS broadcast to admins+drivers)
  socket.on('join_institution', (institutionId) => {
    if (institutionId) {
      socket.join(`institution:${institutionId}`);
    }
  });

  // 2. Client joins personal room for targeted personal notifications
  socket.on('join_user', (userId) => {
    if (userId) {
      socket.join(`user:${userId}`);
    }
  });

  // 3. Client joins role room for role-scoped notification broadcasts
  //    Called with { role, institutionId } after login.
  //    Rooms created: role:student:{instId} / role:driver:{instId} / role:admin:{instId}
  socket.on('join_role', ({ role, institutionId }) => {
    if (!role || !institutionId) return;
    // Map institution_admin → admin room so both admin types receive fleet alerts
    const roomRole = (role === 'institution_admin' || role === 'admin') ? 'admin' : role;
    // Only create role rooms for the three primary roles
    if (['student', 'driver', 'admin'].includes(roomRole)) {
      socket.join(`role:${roomRole}:${institutionId}`);
    }
  });

  // 4. Driver joins their bus-specific room for boarding pulse forecasts
  socket.on('join_bus', (busNumber) => {
    if (busNumber) socket.join(`bus:${busNumber}`);
  });

  socket.on('disconnect', () => {});
});

// ── Routes ────────────────────────────────────────────────────────────────────
app.use('/api/auth',           authLimiter, require('./routes/auth'));
app.use('/api/institutions',   apiLimiter,  require('./routes/institutions'));
app.use('/api/students',       apiLimiter,  require('./routes/students'));
app.use('/api/buses',          apiLimiter,  require('./routes/buses').router);
app.use('/api/feedbacks',      apiLimiter,  require('./routes/feedbacks'));
app.use('/api/attendance',     apiLimiter,  require('./routes/attendance'));
app.use('/api/notifications',  apiLimiter,  require('./routes/notifications').router);
app.use('/api/emergency',      apiLimiter,  require('./routes/emergency'));
app.use('/api/predictions',    apiLimiter,  require('./routes/predictions'));
app.use('/api/reports',        apiLimiter,  require('./routes/reports'));
app.use('/api/boarding_stops', apiLimiter,  require('./routes/boardingStops'));
app.use('/api/ai',             apiLimiter,  require('./routes/ai'));
app.use('/api/allocation',     apiLimiter,  require('./routes/allocation'));
app.use('/api/geocode',        apiLimiter,  require('./routes/geocode'));
app.use('/api/boarding-pulse', apiLimiter,  require('./routes/boardingpulse'));

// GPS push gets its own tighter limiter — applied at route level in buses.js
// This export lets buses.js use it without a circular require
app.set('gpsLimiter', gpsLimiter);

// ── GPS Staleness Cron ────────────────────────────────────────────────────────
// Every 60 s: find buses that haven't sent GPS in >5 min and were "On Route" or
// "Delayed". Flip them to "Standby" and broadcast a socket event so the
// student portal shows "GPS Offline" immediately without needing a page refresh.
const Bus = require('./models/Bus');
const GPS_STALE_MS  = 5  * 60 * 1000;   // 5 minutes
const GPS_CRON_MS   = 60 * 1000;         // check every 60 s

setInterval(async () => {
  try {
    const staleThreshold = new Date(Date.now() - GPS_STALE_MS);
    const staleBuses = await Bus.find({
      status:        { $in: ['On Route', 'Delayed'] },
      gpsUpdatedAt:  { $lt: staleThreshold },
    }).select('_id busNumber institutionId status');

    for (const bus of staleBuses) {
      await Bus.findByIdAndUpdate(bus._id, {
        $set: { status: 'Standby', speed: 0 },
      });
      if (io && bus.institutionId) {
        io.to(`institution:${bus.institutionId}`).emit('bus:gps_stale', {
          busNumber:    bus.busNumber,
          status:       'Standby',
          staleAt:      staleThreshold.toISOString(),
        });
      }
    }
    if (staleBuses.length > 0) {
      console.log(`[GPS-cron] Marked ${staleBuses.length} bus(es) Standby (GPS stale >${GPS_STALE_MS/60000}m)`);
    }
  } catch (err) {
    console.error('[GPS-cron] Error:', err.message);
  }
}, GPS_CRON_MS);

// ── Health check ─────────────────────────────────────────────────────────────
// Used by load balancers (Render, Railway, etc.) and uptime monitors.
// Returns 200 when healthy, 503 when DB is disconnected.
app.get('/health', (_req, res) => {
  const dbState = mongoose.connection.readyState;
  // 0=disconnected, 1=connected, 2=connecting, 3=disconnecting
  const dbStatus = ['disconnected', 'connected', 'connecting', 'disconnecting'][dbState] || 'unknown';
  const healthy  = dbState === 1;

  res.status(healthy ? 200 : 503).json({
    status:    healthy ? 'ok' : 'degraded',
    version:   '4.0-realtime',
    db:        dbStatus,
    uptime:    Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    env:       process.env.NODE_ENV || 'development',
  });
});

// ── Serve React frontend (production only) ───────────────────────────────────
// In production the React app is built into ../dist (one level up from server/).
// Every non-API, non-socket request falls through to index.html so React Router
// handles client-side navigation correctly.
const path = require('path');
const DIST_DIR = path.join(__dirname, '..', 'dist');

if (process.env.NODE_ENV === 'production') {
  const fs = require('fs');
  if (fs.existsSync(DIST_DIR)) {
    // Serve static assets (JS, CSS, images, etc.)
    app.use(express.static(DIST_DIR, { maxAge: '1y', immutable: true }));

    // SPA fallback — all unmatched routes return index.html
    // Must come AFTER all /api/* routes so API routes are not intercepted
    app.get('*', (req, res) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });

    console.log(`📦 Serving React app from ${DIST_DIR}`);
  } else {
    console.warn(`⚠ dist/ not found at ${DIST_DIR} — frontend not served. Run "npm run build" first.`);
    // Still keep root alive so health checks pass
    app.get('/', (_req, res) => {
      res.json({ message: 'Campus Transit API is running (no frontend build found).', version: '4.0-realtime' });
    });
  }
} else {
  // Development: Vite dev server runs separately on port 5173
  app.get('/', (_req, res) => {
    res.json({ message: 'Campus Transit API is running.', version: '4.0-realtime' });
  });
}

// ── Global error handler — must be last, after all routes ─────────────────────
// Catches any error passed via next(err) or thrown in async routes.
// Returns JSON instead of Express's default HTML error page.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  const status  = err.status || err.statusCode || 500;
  const message = err.message || 'Internal server error';

  // Don't leak stack traces in production
  const body = { error: message };
  if (process.env.NODE_ENV !== 'production') {
    body.stack = err.stack;
  }

  console.error(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl} → ${status}:`, message);
  res.status(status).json(body);
});

// ── Connect to MongoDB & start ────────────────────────────────────────────────
const PORT = process.env.PORT || 5000;

mongoose
  .connect(process.env.MONGO_URI)
  .then(async () => {
    console.log('✅ MongoDB connected');
    await seedDemoUsers();
    server.listen(PORT, () => {
      console.log(`🚀 Server running at http://localhost:${PORT}`);
      console.log(`🔌 WebSocket ready on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('❌ MongoDB connection failed:', err.message);
    process.exit(1);
  });
