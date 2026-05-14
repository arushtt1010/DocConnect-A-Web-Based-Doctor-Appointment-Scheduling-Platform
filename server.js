require('dotenv').config();
const express   = require('express');
const http      = require('http');
const path      = require('path');
const cors      = require('cors');
const multer    = require('multer');
const axios     = require('axios');
const fs        = require('fs');
const { Server } = require('socket.io');

const {
  User, Doctor, Appointment, Prescription,
  Queue, VitalsHistory, MedicalRecord, Report
} = require('./db');

const app    = express();
const server = http.createServer(app);
const io     = new Server(server, { cors: { origin: '*' } });

const PORT      = process.env.PORT || 3000;
const publicDir = path.join(__dirname, 'Doctor');
const uploadDir = path.join(__dirname, 'uploads');

if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

// ─── Multer ───────────────────────────────────────────────────────────────────
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename:    (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, unique + path.extname(file.originalname));
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['application/pdf', 'image/jpeg', 'image/png'];
    cb(null, allowed.includes(file.mimetype));
  }
});

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json());
app.use(express.static(publicDir));

// ─── Auth Middleware ──────────────────────────────────────────────────────────
const requireAuth = async (req, res, next) => {
  const token = req.headers['x-user-token'];
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const user = await User.findOne({ token });
    if (!user) return res.status(401).json({ error: 'Invalid token' });
    req.user = user;
    next();
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
};

// ─── Socket.io ────────────────────────────────────────────────────────────────
io.on('connection', (socket) => {
  socket.on('join-doctor-room', (doctorId) => {
    socket.join(`queue-${doctorId}`);
  });
  socket.on('leave-doctor-room', (doctorId) => {
    socket.leave(`queue-${doctorId}`);
  });
});

async function emitQueueUpdate(doctorId) {
  const queue  = await Queue.findOne({ doctorId }).populate('entries.userId', 'firstName lastName');
  const doctor = await Doctor.findById(doctorId);
  const avg    = doctor ? doctor.avgConsultationTime : 15;
  const data   = (queue ? queue.entries : [])
    .filter(e => e.status === 'waiting' || e.status === 'in-progress')
    .sort((a, b) => a.position - b.position)
    .map((e, idx) => ({
      appointmentId: e.appointmentId,
      userId:        e.userId?._id,
      name:          e.userId ? `${e.userId.firstName} ${e.userId.lastName}` : 'Unknown',
      position:      idx + 1,
      waitMinutes:   idx * avg,
      status:        e.status
    }));
  io.to(`queue-${doctorId}`).emit('queue-update', { doctorId, entries: data });
}

// ─── Health ───────────────────────────────────────────────────────────────────
app.get('/api/health', (req, res) =>
  res.json({ ok: true, service: 'MediCare', timestamp: new Date().toISOString() })
);

// ─── Auth ─────────────────────────────────────────────────────────────────────
app.post('/api/auth/register', async (req, res) => {
  try {
    const { firstName, lastName, email, phone, password } = req.body;
    if (!firstName || !lastName || !email || !phone || !password)
      return res.status(400).json({ error: 'All fields are required' });
    if (await User.findOne({ email }))
      return res.status(409).json({ error: 'Email already registered' });

    const bcrypt = require('bcryptjs');
    const hash   = bcrypt.hashSync(password, 10);
    const token  = require('crypto').randomBytes(32).toString('hex');
    const user   = new User({ firstName, lastName, email, phone, passwordHash: hash, token, memberSince: new Date().getFullYear() });
    await user.save();
    res.status(201).json({ token, user: safeUser(user) });
  } catch (err) {
    res.status(500).json({ error: 'Registration failed', details: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
    const bcrypt = require('bcryptjs');
    const user   = await User.findOne({ email });
    if (!user || !bcrypt.compareSync(password, user.passwordHash))
      return res.status(401).json({ error: 'Invalid email or password' });
    user.token = require('crypto').randomBytes(32).toString('hex');
    await user.save();
    res.json({ token: user.token, user: safeUser(user) });
  } catch (err) {
    res.status(500).json({ error: 'Login failed', details: err.message });
  }
});

app.post('/api/auth/logout', requireAuth, async (req, res) => {
  await User.updateOne({ _id: req.user._id }, { token: null });
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => res.json(safeUser(req.user)));

function safeUser(u) {
  return {
    id: u._id, firstName: u.firstName, lastName: u.lastName,
    email: u.email, phone: u.phone, memberSince: u.memberSince,
    dob: u.dob, gender: u.gender, address: u.address,
    city: u.city, state: u.state, zip: u.zip,
    emergencyContact: u.emergencyContact, medicalHistory: u.medicalHistory
  };
}

// ─── Profile ──────────────────────────────────────────────────────────────────
app.put('/api/profile', requireAuth, async (req, res) => {
  try {
    const fields = ['firstName','lastName','phone','dob','gender','address','city','state','zip','emergencyContact','medicalHistory'];
    const update = {};
    fields.forEach(f => { if (req.body[f] !== undefined) update[f] = req.body[f]; });
    const user = await User.findByIdAndUpdate(req.user._id, update, { new: true });
    res.json(safeUser(user));
  } catch { res.status(500).json({ error: 'Failed to update profile' }); }
});

// ─── Doctors ──────────────────────────────────────────────────────────────────
app.get('/api/doctors', async (req, res) => {
  try {
    const { specialty, location, availability } = req.query;
    const q = {};
    if (specialty    && specialty    !== 'all') q.specialty    = specialty;
    if (location     && location     !== 'all') q.location     = location;
    if (availability && availability !== 'all') q.availability = availability;
    const docs = await Doctor.find(q);
    res.json(docs.map(d => ({ ...d.toObject(), id: d._id.toString() })));
  } catch { res.status(500).json({ error: 'Failed to fetch doctors' }); }
});

app.get('/api/doctors/:id', async (req, res) => {
  try {
    const doc = await Doctor.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Doctor not found' });
    res.json({ ...doc.toObject(), id: doc._id.toString() });
  } catch { res.status(500).json({ error: 'Failed to fetch doctor' }); }
});

// ─── Appointments ─────────────────────────────────────────────────────────────
app.get('/api/appointments', requireAuth, async (req, res) => {
  try {
    const { status } = req.query;
    const q = { userId: req.user._id };
    if (status && status !== 'all') q.status = status;
    const appts = await Appointment.find(q)
      .populate('doctorId', 'name specialty location image fee')
      .sort({ createdAt: -1 });
    res.json(appts.map(formatAppt));
  } catch { res.status(500).json({ error: 'Failed to fetch appointments' }); }
});

app.post('/api/appointments', requireAuth, async (req, res) => {
  try {
    const { doctorId, date, time, reason, teleconsultation } = req.body;
    if (!doctorId || !date || !time)
      return res.status(400).json({ error: 'doctorId, date and time are required' });
    const doctor = await Doctor.findById(doctorId);
    if (!doctor) return res.status(404).json({ error: 'Doctor not found' });
    const crypto = require('crypto');
    const id     = 'MC-' + new Date().getFullYear() + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    const appt   = new Appointment({ _id: id, userId: req.user._id, doctorId, date, time, reason: reason || '', teleconsultation: !!teleconsultation, status: 'pending' });
    await appt.save();
    res.status(201).json({ id, status: 'pending' });
  } catch (err) { res.status(500).json({ error: 'Failed to create appointment', details: err.message }); }
});

app.patch('/api/appointments/:id/cancel', requireAuth, async (req, res) => {
  try {
    const appt = await Appointment.findOne({ _id: req.params.id, userId: req.user._id });
    if (!appt) return res.status(404).json({ error: 'Appointment not found' });
    if (appt.status === 'cancelled') return res.status(400).json({ error: 'Already cancelled' });
    appt.status = 'cancelled';
    await appt.save();
    // Remove from queue if present
    await removeFromQueue(appt.doctorId, req.params.id);
    await emitQueueUpdate(appt.doctorId.toString());
    res.json({ ok: true });
  } catch { res.status(500).json({ error: 'Failed to cancel appointment' }); }
});

app.patch('/api/appointments/:id/reschedule', requireAuth, async (req, res) => {
  try {
    const { date, time } = req.body;
    if (!date || !time) return res.status(400).json({ error: 'date and time required' });
    const appt = await Appointment.findOne({ _id: req.params.id, userId: req.user._id });
    if (!appt) return res.status(404).json({ error: 'Appointment not found' });
    appt.date = date; appt.time = time; appt.status = 'pending';
    await appt.save();
    res.json({ ok: true });
  } catch { res.status(500).json({ error: 'Failed to reschedule appointment' }); }
});

app.patch('/api/appointments/:id/complete', requireAuth, async (req, res) => {
  try {
    const appt = await Appointment.findOne({ _id: req.params.id, userId: req.user._id });
    if (!appt) return res.status(404).json({ error: 'Appointment not found' });
    appt.status = 'completed';
    await appt.save();
    await removeFromQueue(appt.doctorId, req.params.id);
    await emitQueueUpdate(appt.doctorId.toString());
    res.json({ ok: true });
  } catch { res.status(500).json({ error: 'Failed to complete appointment' }); }
});

function formatAppt(a) {
  return {
    id: a._id, date: a.date, time: a.time, reason: a.reason,
    teleconsultation: a.teleconsultation, status: a.status, createdAt: a.createdAt,
    doctor: a.doctorId ? { id: a.doctorId._id, name: a.doctorId.name, specialty: a.doctorId.specialty, location: a.doctorId.location, image: a.doctorId.image, fee: a.doctorId.fee } : null,
    payment: a.paymentStatus ? { status: a.paymentStatus, amount: a.paymentAmount, date: a.paymentDate } : null
  };
}

// ─── Payments ─────────────────────────────────────────────────────────────────
app.post('/api/payments', requireAuth, async (req, res) => {
  try {
    const { appointmentId, paymentMethod } = req.body;
    if (!appointmentId) return res.status(400).json({ error: 'appointmentId required' });
    const appt = await Appointment.findOne({ _id: appointmentId, userId: req.user._id });
    if (!appt) return res.status(404).json({ error: 'Appointment not found' });
    if (appt.paymentStatus === 'paid') return res.status(400).json({ error: 'Already paid' });
    const doctor = await Doctor.findById(appt.doctorId);
    appt.paymentStatus = 'paid';
    appt.paymentAmount = doctor.fee;
    appt.paymentDate   = new Date();
    appt.paymentMethod = paymentMethod || 'card';
    appt.status        = 'confirmed';
    await appt.save();
    res.json({
      ok: true, appointmentId, amount: doctor.fee,
      status: 'paid', paymentMethod: appt.paymentMethod,
      doctorName: doctor.name, doctorSpecialty: doctor.specialty,
      location: doctor.location,
      message: `Payment of ₹${doctor.fee} successful.`
    });
  } catch { res.status(500).json({ error: 'Payment processing failed' }); }
});

app.get('/api/payments', requireAuth, async (req, res) => {
  try {
    const payments = await Appointment.find({ userId: req.user._id, paymentStatus: { $exists: true, $ne: null } })
      .populate('doctorId', 'name').sort({ paymentDate: -1 });
    res.json(payments.map(p => ({ id: p._id, paymentStatus: p.paymentStatus, paymentAmount: p.paymentAmount, paymentDate: p.paymentDate, doctorName: p.doctorId?.name || 'Unknown' })));
  } catch { res.status(500).json({ error: 'Failed to fetch payments' }); }
});

// ─── Prescriptions ────────────────────────────────────────────────────────────
app.get('/api/prescriptions', requireAuth, async (req, res) => {
  try {
    const list = await Prescription.find({ userId: req.user._id }).populate('doctorId', 'name').sort({ date: -1 });
    res.json(list.map(p => ({ id: p._id, date: p.date, medication: p.medication, dosage: p.dosage, instructions: p.instructions, status: p.status, doctorName: p.doctorId?.name || 'Unknown' })));
  } catch { res.status(500).json({ error: 'Failed to fetch prescriptions' }); }
});

// ─── Queue ────────────────────────────────────────────────────────────────────
app.get('/api/queue/:doctorId', async (req, res) => {
  try {
    const { doctorId } = req.params;
    const queue  = await Queue.findOne({ doctorId }).populate('entries.userId', 'firstName lastName');
    const doctor = await Doctor.findById(doctorId);
    const avg    = doctor?.avgConsultationTime || 15;
    const active = (queue ? queue.entries : [])
      .filter(e => e.status === 'waiting' || e.status === 'in-progress')
      .sort((a, b) => a.position - b.position);
    res.json({
      doctorId,
      total: active.length,
      avgConsultationTime: avg,
      entries: active.map((e, i) => ({
        appointmentId: e.appointmentId,
        userId:        e.userId?._id,
        name:          e.userId ? `${e.userId.firstName} ${e.userId.lastName}` : 'Unknown',
        position:      i + 1,
        waitMinutes:   i * avg,
        status:        e.status
      }))
    });
  } catch (err) { res.status(500).json({ error: 'Failed to fetch queue', details: err.message }); }
});

app.post('/api/queue/:doctorId/join', requireAuth, async (req, res) => {
  try {
    const { doctorId } = req.params;
    const { appointmentId } = req.body;
    if (!appointmentId) return res.status(400).json({ error: 'appointmentId required' });
    const appt = await Appointment.findOne({ _id: appointmentId, userId: req.user._id, doctorId });
    if (!appt) return res.status(404).json({ error: 'Appointment not found' });

    let queue = await Queue.findOne({ doctorId });
    if (!queue) queue = new Queue({ doctorId, entries: [] });

    const already = queue.entries.find(e => e.appointmentId === appointmentId && e.status === 'waiting');
    if (already) return res.status(400).json({ error: 'Already in queue' });

    const waiting  = queue.entries.filter(e => e.status === 'waiting' || e.status === 'in-progress');
    const position = waiting.length + 1;
    queue.entries.push({ userId: req.user._id, appointmentId, position, status: 'waiting' });
    await queue.save();
    await emitQueueUpdate(doctorId);

    const doctor = await Doctor.findById(doctorId);
    res.json({ ok: true, position, waitMinutes: (position - 1) * (doctor?.avgConsultationTime || 15) });
  } catch (err) { res.status(500).json({ error: 'Failed to join queue', details: err.message }); }
});

app.delete('/api/queue/:doctorId/leave', requireAuth, async (req, res) => {
  try {
    const { doctorId } = req.params;
    const { appointmentId } = req.body;
    await removeFromQueue(doctorId, appointmentId);
    await emitQueueUpdate(doctorId);
    res.json({ ok: true });
  } catch { res.status(500).json({ error: 'Failed to leave queue' }); }
});

app.patch('/api/queue/:doctorId/next', requireAuth, async (req, res) => {
  try {
    const { doctorId } = req.params;
    const queue = await Queue.findOne({ doctorId });
    if (!queue) return res.status(404).json({ error: 'No queue found' });
    const current = queue.entries.find(e => e.status === 'in-progress');
    if (current) current.status = 'done';
    const next = queue.entries
      .filter(e => e.status === 'waiting')
      .sort((a, b) => a.position - b.position)[0];
    if (next) next.status = 'in-progress';
    await queue.save();
    await emitQueueUpdate(doctorId);
    res.json({ ok: true, next: next?.appointmentId || null });
  } catch { res.status(500).json({ error: 'Failed to advance queue' }); }
});

async function removeFromQueue(doctorId, appointmentId) {
  const queue = await Queue.findOne({ doctorId });
  if (!queue) return;
  queue.entries = queue.entries.filter(e => e.appointmentId !== appointmentId || e.status === 'done');
  await queue.save();
}

// ─── Vitals ───────────────────────────────────────────────────────────────────
app.get('/api/vitals', requireAuth, async (req, res) => {
  try {
    const vitals = await VitalsHistory.find({ userId: req.user._id }).sort({ date: -1 }).limit(30);
    res.json(vitals);
  } catch { res.status(500).json({ error: 'Failed to fetch vitals' }); }
});

app.post('/api/vitals', requireAuth, async (req, res) => {
  try {
    const { bp_systolic, bp_diastolic, weight, sugar, heartRate, notes, date } = req.body;
    const entry = new VitalsHistory({ userId: req.user._id, bp_systolic, bp_diastolic, weight, sugar, heartRate, notes, date: date ? new Date(date) : new Date() });
    await entry.save();
    res.status(201).json(entry);
  } catch (err) { res.status(500).json({ error: 'Failed to save vitals', details: err.message }); }
});

// ─── Medical Records ──────────────────────────────────────────────────────────
app.get('/api/records', requireAuth, async (req, res) => {
  try {
    const records = await MedicalRecord.find({ userId: req.user._id })
      .populate('doctorId', 'name specialty')
      .sort({ date: -1 });
    res.json(records);
  } catch { res.status(500).json({ error: 'Failed to fetch records' }); }
});

app.post('/api/records', requireAuth, async (req, res) => {
  try {
    const { doctorId, appointmentId, diagnosis, notes, type, date } = req.body;
    const record = new MedicalRecord({ userId: req.user._id, doctorId, appointmentId, diagnosis, notes, type: type || 'consultation', date: date ? new Date(date) : new Date() });
    await record.save();
    res.status(201).json(record);
  } catch (err) { res.status(500).json({ error: 'Failed to create record', details: err.message }); }
});

// ─── Reports (PDF Upload/Download) ───────────────────────────────────────────
app.post('/api/reports/upload', requireAuth, upload.single('report'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded or invalid type' });
    const { reportType } = req.body;
    const report = new Report({
      userId:       req.user._id,
      filename:     req.file.filename,
      originalName: req.file.originalname,
      mimetype:     req.file.mimetype,
      size:         req.file.size,
      reportType:   reportType || 'other',
      filePath:     req.file.path
    });
    await report.save();
    res.status(201).json({ id: report._id, originalName: report.originalName, reportType: report.reportType, uploadDate: report.uploadDate });
  } catch (err) { res.status(500).json({ error: 'Upload failed', details: err.message }); }
});

app.get('/api/reports', requireAuth, async (req, res) => {
  try {
    const reports = await Report.find({ userId: req.user._id }).sort({ uploadDate: -1 });
    res.json(reports.map(r => ({ id: r._id, originalName: r.originalName, reportType: r.reportType, size: r.size, uploadDate: r.uploadDate })));
  } catch { res.status(500).json({ error: 'Failed to fetch reports' }); }
});

app.get('/api/reports/:id/download', requireAuth, async (req, res) => {
  try {
    const report = await Report.findOne({ _id: req.params.id, userId: req.user._id });
    if (!report) return res.status(404).json({ error: 'Report not found' });
    if (!fs.existsSync(report.filePath)) return res.status(404).json({ error: 'File not found on server' });
    res.setHeader('Content-Disposition', `attachment; filename="${report.originalName}"`);
    res.setHeader('Content-Type', report.mimetype || 'application/octet-stream');
    fs.createReadStream(report.filePath).pipe(res);
  } catch { res.status(500).json({ error: 'Download failed' }); }
});

// ─── Dashboard Stats ──────────────────────────────────────────────────────────
app.get('/api/dashboard/stats', requireAuth, async (req, res) => {
  try {
    const uid = req.user._id;
    const [upcoming, completed, pendingPayments, prescriptions, vitalsCount, reportsCount] = await Promise.all([
      Appointment.countDocuments({ userId: uid, status: { $in: ['confirmed', 'pending'] } }),
      Appointment.countDocuments({ userId: uid, status: 'completed' }),
      Appointment.countDocuments({ userId: uid, paymentStatus: 'pending' }),
      Prescription.countDocuments({ userId: uid }),
      VitalsHistory.countDocuments({ userId: uid }),
      Report.countDocuments({ userId: uid })
    ]);
    res.json({ upcoming, completed, pendingPayments, prescriptions, vitalsCount, reportsCount });
  } catch { res.status(500).json({ error: 'Failed to fetch stats' }); }
});

// ─── Emergency Nearby Hospitals ───────────────────────────────────────────────
app.get('/api/emergency/nearby', async (req, res) => {
  try {
    const { lat, lng } = req.query;
    if (!lat || !lng) return res.status(400).json({ error: 'lat and lng required' });

    const apiKey = process.env.GOOGLE_MAPS_API_KEY;

    // If no real API key configured, return mock data for development
    if (!apiKey || apiKey === 'YOUR_GOOGLE_MAPS_API_KEY_HERE') {
      return res.json({ hospitals: getMockHospitals(parseFloat(lat), parseFloat(lng)) });
    }

    const url = `https://maps.googleapis.com/maps/api/place/nearbysearch/json?location=${lat},${lng}&radius=5000&type=hospital&key=${apiKey}`;
    const { data } = await axios.get(url);

    const hospitals = (data.results || []).slice(0, 8).map(p => {
      const dlat = p.geometry.location.lat - parseFloat(lat);
      const dlng = p.geometry.location.lng - parseFloat(lng);
      const dist = Math.round(Math.sqrt(dlat * dlat + dlng * dlng) * 111 * 100) / 100;
      return {
        id:      p.place_id,
        name:    p.name,
        address: p.vicinity,
        lat:     p.geometry.location.lat,
        lng:     p.geometry.location.lng,
        distanceKm: dist,
        etaMinutes: Math.round(dist * 3),
        open:    p.opening_hours?.open_now,
        rating:  p.rating
      };
    }).sort((a, b) => a.distanceKm - b.distanceKm);

    res.json({ hospitals });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch nearby hospitals', details: err.message });
  }
});

function getMockHospitals(lat, lng) {
  const offsets = [
    { name: 'City General Hospital',      addr: '12 Main Street',         phone: '+91 98765 43210', d: 0.8 },
    { name: 'Apollo Medical Centre',       addr: '45 Park Avenue',         phone: '+91 98765 11111', d: 1.2 },
    { name: 'Sunrise Emergency Hospital',  addr: '7 Ring Road',            phone: '+91 98765 22222', d: 1.9 },
    { name: 'Care & Cure Hospital',        addr: '88 West End Lane',       phone: '+91 98765 33333', d: 2.4 },
    { name: 'National Medical Institute',  addr: '3 Hospital Road',        phone: '+91 98765 44444', d: 3.1 }
  ];
  return offsets.map((h, i) => ({
    id:          `mock-${i}`,
    name:        h.name,
    address:     h.addr,
    phone:       h.phone,
    lat:         lat + (Math.random() - 0.5) * 0.05,
    lng:         lng + (Math.random() - 0.5) * 0.05,
    distanceKm:  h.d,
    etaMinutes:  Math.round(h.d * 3),
    open:        true,
    rating:      (4 + Math.random()).toFixed(1)
  }));
}

// ─── SPA Fallback ─────────────────────────────────────────────────────────────
app.get('*', (req, res) => res.sendFile(path.join(publicDir, 'index.html')));

// ─── Start ────────────────────────────────────────────────────────────────────
server.listen(PORT, () => {
  console.log(`✅ MediCare backend running at http://localhost:${PORT}`);
});
