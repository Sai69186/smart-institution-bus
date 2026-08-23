/**
 * seed.js
 * Seeds three tiers of demo data:
 *   1. Super Admin (platform level)
 *   2. Two demo institutions + their institution_admins
 *   3. Legacy demo users (admin/student/driver) attached to institution 1
 *      for backward-compat with existing frontend mock data
 */

const User        = require('./models/User');
const Student     = require('./models/Student');
const Institution = require('./models/Institution');
const Bus         = require('./models/Bus');
const PredictionLog = require('./models/PredictionLog');

// ── Demo institutions ─────────────────────────────────────────────────────────
const INSTITUTIONS = [
  {
    name:        'Vignan LARA Institute of Technology',
    address:     'Vadlamudi, Guntur',
    city:        'Guntur',
    state:       'Andhra Pradesh',
    contactEmail:'admin@vignan.edu',
    contactPhone:'+91 863 234 5678',
    campusLat:   16.2356,
    campusLng:   80.5605,
    campusName:  'Vignan LARA Main Campus',
    status:      'active',
    _seedKey:    'vignan',
  },
  {
    name:        'Sri Demo College of Engineering',
    address:     'MVP Colony, Visakhapatnam',
    city:        'Visakhapatnam',
    state:       'Andhra Pradesh',
    contactEmail:'admin@sridemo.edu',
    contactPhone:'+91 891 234 5678',
    campusLat:   17.7231,
    campusLng:   83.3013,
    campusName:  'Sri Demo Main Campus',
    status:      'active',
    _seedKey:    'sridemo',
  },
];

// ── Users to seed ─────────────────────────────────────────────────────────────
const buildUsers = (instMap) => [
  // Platform super admin — no institution
  {
    name:     'Platform Super Admin',
    email:    'superadmin@platform.com',
    password: 'super123',
    phone:    '+91 99000 00000',
    role:     'super_admin',
    institutionId: null,
  },
  // Institution admins — one per institution
  {
    name:          'Vignan Admin',
    email:         'admin@vignan.edu',
    password:      'admin123',
    phone:         '+91 99000 00001',
    role:          'institution_admin',
    institutionId: instMap['vignan'],
  },
  {
    name:          'Sri Demo Admin',
    email:         'admin@sridemo.edu',
    password:      'admin123',
    phone:         '+91 99000 00002',
    role:          'institution_admin',
    institutionId: instMap['sridemo'],
  },
  // Legacy admin (role='admin') for backward-compat
  {
    name:          'Admin (Principal Office)',
    email:         'admin@institution.edu',
    password:      'admin123',
    phone:         '+91 99000 00003',
    role:          'admin',
    institutionId: instMap['vignan'],
  },
  // Demo student
  {
    name:          'Rahul Kumar',
    email:         'rahul.kumar@student.edu',
    password:      'student123',
    phone:         '+91 98765 43210',
    role:          'student',
    studentId:     'STU001',
    institutionId: instMap['vignan'],
  },
  // Demo driver
  {
    name:          'Vikram Singh',
    email:         'vikram.singh@transit.edu',
    password:      'driver123',
    phone:         '+91 97000 10001',
    role:          'driver',
    institutionId: instMap['vignan'],
  },
];

const demoStudentProfile = (instId) => ({
  institutionId:      instId,
  studentId:          'STU001',
  name:               'Rahul Kumar',
  email:              'rahul.kumar@student.edu',
  phone:              '+91 98765 43210',
  department:         'Computer Science',
  year:               '3rd Year',
  assignedRoute:      'Route A — Guntur → Vignan LARA',
  assignedBus:        'VL-A01',
  pickupPoint:        'Guntur RTC Complex',
  predBoardingTime:   '07:32 AM',
  actualBoardingTime: '07:34 AM',
  attendanceStatus:   'Boarded',
});

// ── Real bus routes to Vignan LARA (Vadlamudi campus) ────────────────────────
// All routes pass through real towns/villages along the actual roads
// Coordinates verified from Wikipedia, latlong.net, OpenStreetMap
const VIGNAN_ROUTES = [
  {
    // NH-16 Guntur city → campus (~15 km)
    name:  'Route A — Guntur → Vignan LARA',
    stops: [
      'Guntur RTC Complex',
      'Brodipet Stop',
      'Arundelpet Junction',
      'Guntur Highway Gate',
      'Nallapadu Gate',
      'Ippatam Village',
      'Vadlamudi Bus Stand',
      'Vignan LARA — Main Campus',
    ],
    codes: ['A01', 'A02', 'A03'],
  },
  {
    // Tenali → Vadlamudi via NH-16 (~11 km)
    name:  'Route B — Tenali → Vignan LARA',
    stops: [
      'Tenali Bus Stand',
      'Tenali Railway Station Stop',
      'Kolluru Village',
      'Pedaparupudi Junction',
      'Kollipara Village Stop',
      'Vadlamudi Junction',
      'Vignan LARA — Main Campus',
    ],
    codes: ['B01', 'B02'],
  },
  {
    // Amaravati Capital → Guntur → campus (~50 km)
    name:  'Route C — Amaravati → Vignan LARA',
    stops: [
      'Amaravati Capital Stop',
      'Undavalli Junction',
      'Tadepalli Gate',
      'Mangalagiri Bypass',
      'Guntur Highway Gate',
      'Nallapadu Gate',
      'Vadlamudi Bus Stand',
      'Vignan LARA — Main Campus',
    ],
    codes: ['C01', 'C02'],
  },
  {
    // Chebrolu → campus via Vadlamudi (~8 km)
    name:  'Route D — Chebrolu → Vignan LARA',
    stops: [
      'Chebrolu Bus Stand',
      'Chebrolu Cross Roads',
      'Thullur Village',
      'Vadlamudi Bus Stand',
      'Vignan LARA — Main Campus',
    ],
    codes: ['D01'],
  },
  {
    // Narasaraopeta → Guntur → campus (~60 km via NH-16)
    name:  'Route E — Narasaraopeta → Vignan LARA',
    stops: [
      'Narasaraopeta Bus Stand',
      'Sattenapalli Junction',
      'Piduguralla Stop',
      'Vinukonda Road Stop',
      'Guntur RTC Complex',
      'Guntur Highway Gate',
      'Vadlamudi Bus Stand',
      'Vignan LARA — Main Campus',
    ],
    codes: ['E01', 'E02'],
  },
  {
    // Bapatla → Repalle → Tenali → campus (~55 km)
    name:  'Route F — Bapatla → Vignan LARA',
    stops: [
      'Bapatla Bus Stand',
      'Bapatla Railway Station Stop',
      'Cherukupalli Junction',
      'Repalle Bus Stand',
      'Nizampatnam Road Stop',
      'Ponnuru Bus Stand',
      'Tenali Bus Stand',
      'Vignan LARA — Main Campus',
    ],
    codes: ['F01', 'F02'],
  },
  {
    // Repalle → Ponnuru → Tenali → campus
    name:  'Route G — Repalle → Vignan LARA',
    stops: [
      'Repalle Bus Stand',
      'Karlapalem Stop',
      'Ponnuru Bus Stand',
      'Kolluru Village',
      'Tenali Bus Stand',
      'Pedaparupudi Junction',
      'Vignan LARA — Main Campus',
    ],
    codes: ['G01'],
  },
  {
    // Gollapudi (Vijayawada suburb) → Mangalagiri → campus (~45 km)
    name:  'Route H — Gollapudi → Vignan LARA',
    stops: [
      'Gollapudi Bus Stop',
      'Vijayawada Bypass',
      'Kankipadu Road Stop',
      'Tadepalli Gate',
      'Mangalagiri Bypass',
      'Guntur Highway Gate',
      'Nallapadu Gate',
      'Vadlamudi Bus Stand',
      'Vignan LARA — Main Campus',
    ],
    codes: ['H01', 'H02'],
  },
  {
    // Ponnuru → Tenali → campus (direct)
    name:  'Route I — Ponnuru → Vignan LARA',
    stops: [
      'Ponnuru Bus Stand',
      'Muppalla Village',
      'Bhattiprolu Stop',
      'Tenali Bus Stand',
      'Pedaparupudi Junction',
      'Kollipara Village Stop',
      'Vignan LARA — Main Campus',
    ],
    codes: ['I01'],
  },
  {
    // Hostel & campus internal shuttle
    name:  'Route J — Campus Shuttle',
    stops: [
      'Vadlamudi Bus Stand',
      'VLITS Main Gate',
      'Hostel Block — VLITS',
      'Vignan LARA — Main Campus',
    ],
    codes: ['J01'],
  },
];

const buildChecklist = (stops) => [
  { task: 'Pre-trip safety inspection completed', done: false },
  { task: 'Fuel level confirmed (>30%)',           done: false },
  { task: 'GPS transmitter activated',             done: false },
  ...stops.slice(0, -1).map((s, i) => ({ task: `Stop ${i + 1} — ${s}`, done: false })),
  { task: 'Destination — Main Campus',            done: false },
];

// ── All boarding stops with real GPS coordinates ──────────────────────────────
// Sources: Wikipedia, latlong.net, OpenStreetMap
const VIGNAN_STOPS = [
  // ── Campus ────────────────────────────────────────────────────────────────
  { name: 'Vignan LARA — Main Campus',  lat: 16.2356, lng: 80.5605 },
  { name: 'VLITS Main Gate',            lat: 16.2360, lng: 80.5600 },
  { name: 'Hostel Block — VLITS',       lat: 16.2350, lng: 80.5610 },

  // ── Vadlamudi area ────────────────────────────────────────────────────────
  { name: 'Vadlamudi Bus Stand',        lat: 16.2370, lng: 80.5580 },
  { name: 'Vadlamudi Junction',         lat: 16.2380, lng: 80.5560 },
  { name: 'Ippatam Village',            lat: 16.2500, lng: 80.5500 },

  // ── Guntur city ───────────────────────────────────────────────────────────
  { name: 'Guntur RTC Complex',         lat: 16.3070, lng: 80.4370 },
  { name: 'Brodipet Stop',              lat: 16.2890, lng: 80.4780 },
  { name: 'Arundelpet Junction',        lat: 16.3040, lng: 80.4560 },
  { name: 'Guntur Highway Gate',        lat: 16.2950, lng: 80.4700 },
  { name: 'Nallapadu Gate',             lat: 16.2680, lng: 80.5050 },

  // ── Chebrolu area ─────────────────────────────────────────────────────────
  { name: 'Chebrolu Bus Stand',         lat: 16.2100, lng: 80.5240 },
  { name: 'Chebrolu Cross Roads',       lat: 16.2110, lng: 80.5250 },
  { name: 'Thullur Village',            lat: 16.2200, lng: 80.5380 },

  // ── Tenali area ───────────────────────────────────────────────────────────
  { name: 'Tenali Bus Stand',           lat: 16.2400, lng: 80.6440 },
  { name: 'Tenali Railway Station Stop',lat: 16.2440, lng: 80.6400 },
  { name: 'Tenali Road Stop',           lat: 16.2390, lng: 80.6450 },
  { name: 'Pedaparupudi Junction',      lat: 16.2420, lng: 80.6100 },
  { name: 'Kollipara Village Stop',     lat: 16.2300, lng: 80.5900 },
  { name: 'Kolluru Village',            lat: 16.2350, lng: 80.6300 },

  // ── Amaravati / Mangalagiri area ──────────────────────────────────────────
  { name: 'Amaravati Capital Stop',     lat: 16.5165, lng: 80.5159 },
  { name: 'Undavalli Junction',         lat: 16.4890, lng: 80.5940 },
  { name: 'Tadepalli Gate',             lat: 16.4820, lng: 80.6020 },
  { name: 'Mangalagiri Bypass',         lat: 16.4300, lng: 80.5580 },

  // ── Narasaraopeta direction (~60 km NW) ───────────────────────────────────
  { name: 'Narasaraopeta Bus Stand',    lat: 16.2253, lng: 80.0655 },
  { name: 'Sattenapalli Junction',      lat: 16.3916, lng: 80.1511 },
  { name: 'Piduguralla Stop',           lat: 16.4730, lng: 79.8870 },
  { name: 'Vinukonda Road Stop',        lat: 16.0539, lng: 79.7366 },

  // ── Bapatla direction (~55 km south) ─────────────────────────────────────
  { name: 'Bapatla Bus Stand',          lat: 15.8966, lng: 80.4604 },
  { name: 'Bapatla Railway Station Stop', lat: 15.9010, lng: 80.4580 },
  { name: 'Cherukupalli Junction',      lat: 16.0500, lng: 80.3900 },

  // ── Repalle direction (~45 km SW) ────────────────────────────────────────
  { name: 'Repalle Bus Stand',          lat: 16.0170, lng: 80.8280 },
  { name: 'Karlapalem Stop',            lat: 16.0700, lng: 80.6900 },
  { name: 'Nizampatnam Road Stop',      lat: 15.9030, lng: 80.6770 },

  // ── Ponnuru direction (~30 km SE) ─────────────────────────────────────────
  { name: 'Ponnuru Bus Stand',          lat: 16.0655, lng: 80.5520 },
  { name: 'Muppalla Village',           lat: 16.1500, lng: 80.5700 },
  { name: 'Bhattiprolu Stop',           lat: 16.1050, lng: 80.5850 },

  // ── Gollapudi / Vijayawada direction ─────────────────────────────────────
  { name: 'Gollapudi Bus Stop',         lat: 16.5000, lng: 80.5720 },
  { name: 'Vijayawada Bypass',          lat: 16.5150, lng: 80.6000 },
  { name: 'Kankipadu Road Stop',        lat: 16.4300, lng: 80.6500 },
];

// ── Main seed function ────────────────────────────────────────────────────────
const seedDemoUsers = async () => {
  try {
    const BoardingStop = require('./models/BoardingStop');

    // 1. Seed/update institutions — always update campusLat/campusLng to correct values
    const instMap = {};
    for (const inst of INSTITUTIONS) {
      const { _seedKey, ...data } = inst;
      let doc = await Institution.findOne({ name: data.name });
      if (!doc) {
        doc = await Institution.create(data);
        console.log(`✅ Seeded institution: ${data.name}`);
      } else {
        // Always update campus coordinates to fix wrong location
        await Institution.findByIdAndUpdate(doc._id, {
          $set: { campusLat: data.campusLat, campusLng: data.campusLng, campusName: data.campusName }
        });
      }
      instMap[_seedKey] = doc._id;
    }

    // 2. Seed users
    for (const demo of buildUsers(instMap)) {
      const exists = await User.findOne({ email: demo.email });
      if (!exists) {
        await new User(demo).save();
        console.log(`✅ Seeded user: ${demo.name} (${demo.role})`);
      } else {
        // Backfill institutionId on existing users if missing
        if (demo.institutionId && !exists.institutionId) {
          exists.institutionId = demo.institutionId;
          await exists.save();
        }
      }

      // Seed demo student profile
      if (demo.role === 'student') {
        const profileExists = await Student.findOne({
          institutionId: demo.institutionId,
          studentId:     'STU001',
        });
        if (!profileExists) {
          await Student.create(demoStudentProfile(demo.institutionId));
          console.log(`✅ Seeded student profile: STU001`);
        }
      }
    }

    // 3. Seed buses for Vignan LARA — upsert so new routes/stops replace old ones
    const vignanId = instMap['vignan'];
    for (const route of VIGNAN_ROUTES) {
      for (const code of route.codes) {
        const busNumber = `VL-${code}`;
        const checklist = buildChecklist(route.stops);
        const busData = {
          institutionId:   vignanId,
          busNumber,
          route:           route.name,
          capacity:        40,
          occupied:        0,
          status:          'Standby',
          stopSequence:    route.stops,
          driverChecklist: checklist,
          nextStop:        route.stops[0],
          etaToNextStop:   0,
        };
        const updated = await Bus.findOneAndUpdate(
          { institutionId: vignanId, busNumber },
          { $set: busData },
          { upsert: true, returnDocument: 'after' }
        );
        console.log(`✅ Upserted bus: ${busNumber} (${route.name})`);
      }
    }

    // 4. Upsert boarding stops for Vignan LARA — updates coords if already exist
    for (const stop of VIGNAN_STOPS) {
      await BoardingStop.findOneAndUpdate(
        { institutionId: vignanId, name: stop.name },
        { $set: { institutionId: vignanId, ...stop, isActive: true } },
        { upsert: true }
      );
    }
    console.log(`✅ Upserted ${VIGNAN_STOPS.length} boarding stops.`);

    console.log('✅ Seed complete.');
  } catch (err) {
    console.error('Seed error:', err.message);
  }
};

module.exports = seedDemoUsers;
