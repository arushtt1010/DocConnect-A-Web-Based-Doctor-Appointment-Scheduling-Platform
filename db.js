const mongoose = require('mongoose');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/medicare';

// ─── Connect to MongoDB ────────────────────────────────────────────────────────
mongoose.connect(MONGODB_URI).catch(err => {
  console.error('MongoDB Connection Error:', err.message);
  if (err.message.includes('connect ECONNREFUSED')) {
    console.log('\n⚠️  MongoDB is not running locally.');
    console.log('To use MongoDB, either:');
    console.log('1. Start MongoDB locally: mongod');
    console.log('2. Use MongoDB Atlas: mongodb+srv://user:pass@cluster.mongodb.net/medicare');
    console.log('3. Set MONGODB_URI environment variable');
  }
});

const db = mongoose.connection;

// ─── User Schema ──────────────────────────────────────────────────────────────
const userSchema = new mongoose.Schema(
  {
    firstName: { type: String, required: true },
    lastName:  { type: String, required: true },
    email:     { type: String, required: true, unique: true },
    phone:     { type: String, required: true },
    passwordHash: { type: String, required: true },
    token:     String,
    memberSince: Date,
    dob:       String,
    gender:    { type: String, default: 'male' },
    address:   String,
    city:      String,
    state:     String,
    zip:       String,
    emergencyContact: String,
    medicalHistory:   String
  },
  { timestamps: true }
);

const User = mongoose.model('User', userSchema);

// ─── Doctor Schema ────────────────────────────────────────────────────────────
const doctorSchema = new mongoose.Schema(
  {
    name:         { type: String, required: true },
    specialty:    { type: String, required: true },
    location:     { type: String, required: true },
    availability: { type: String, required: true },
    image:        String,
    rating:       { type: Number, default: 4.5 },
    fee:          { type: Number, default: 1000 },
    description:  String,
    availableDates: [String],
    availableTimes: [String],
    avgConsultationTime: { type: Number, default: 15 }  // minutes per patient
  },
  { timestamps: true }
);

const Doctor = mongoose.model('Doctor', doctorSchema);

// ─── Appointment Schema ───────────────────────────────────────────────────────
const appointmentSchema = new mongoose.Schema(
  {
    _id:    String,
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    doctorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', required: true },
    date:   { type: String, required: true },
    time:   { type: String, required: true },
    reason: String,
    teleconsultation: { type: Boolean, default: false },
    status: { type: String, default: 'pending' },
    paymentStatus:  String,
    paymentAmount:  Number,
    paymentDate:    String,
    paymentMethod:  { type: String, default: 'card' },
    createdAt:      { type: Date, default: Date.now }
  }
);

const Appointment = mongoose.model('Appointment', appointmentSchema);

// ─── Prescription Schema ──────────────────────────────────────────────────────
const prescriptionSchema = new mongoose.Schema(
  {
    userId:    { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    doctorId:  { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', required: true },
    appointmentId: { type: String, ref: 'Appointment' },
    date:      { type: String, required: true },
    medication:{ type: String, required: true },
    dosage:    String,
    instructions: String,
    status:    { type: String, default: 'Active' }
  },
  { timestamps: true }
);

const Prescription = mongoose.model('Prescription', prescriptionSchema);

// ─── Queue Schema ─────────────────────────────────────────────────────────────
const queueEntrySchema = new mongoose.Schema({
  userId:        { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  appointmentId: { type: String, required: true },
  position:      { type: Number, required: true },
  joinedAt:      { type: Date, default: Date.now },
  status:        { type: String, default: 'waiting' }  // waiting | in-progress | done
});

const queueSchema = new mongoose.Schema(
  {
    doctorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', required: true, unique: true },
    entries:  [queueEntrySchema]
  },
  { timestamps: true }
);

const Queue = mongoose.model('Queue', queueSchema);

// ─── VitalsHistory Schema ─────────────────────────────────────────────────────
const vitalsHistorySchema = new mongoose.Schema(
  {
    userId:       { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    date:         { type: Date, default: Date.now },
    bp_systolic:  Number,   // mmHg
    bp_diastolic: Number,   // mmHg
    weight:       Number,   // kg
    sugar:        Number,   // mg/dL
    heartRate:    Number,   // bpm
    notes:        String
  },
  { timestamps: true }
);

const VitalsHistory = mongoose.model('VitalsHistory', vitalsHistorySchema);

// ─── MedicalRecord Schema ─────────────────────────────────────────────────────
const medicalRecordSchema = new mongoose.Schema(
  {
    userId:        { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    doctorId:      { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor' },
    appointmentId: { type: String, ref: 'Appointment' },
    date:          { type: Date, default: Date.now },
    diagnosis:     String,
    notes:         String,
    type:          { type: String, default: 'consultation' }  // consultation | lab | imaging
  },
  { timestamps: true }
);

const MedicalRecord = mongoose.model('MedicalRecord', medicalRecordSchema);

// ─── Report Schema ────────────────────────────────────────────────────────────
const reportSchema = new mongoose.Schema(
  {
    userId:       { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    filename:     { type: String, required: true },   // stored filename (uuid)
    originalName: { type: String, required: true },   // original upload name
    mimetype:     String,
    size:         Number,
    reportType:   { type: String, default: 'other' }, // blood | xray | mri | other
    uploadDate:   { type: Date, default: Date.now },
    filePath:     String
  },
  { timestamps: true }
);

const Report = mongoose.model('Report', reportSchema);

// ─── Seed Doctors ─────────────────────────────────────────────────────────────
const seedDoctorsAsync = async () => {
  try {
    const count = await Doctor.countDocuments();
    if (count === 0) {
      const doctors = [
        {
          name: 'Dr. Sunny Singh',
          specialty: 'cardiology',
          location: 'main',
          availability: 'today',
          image: 'https://images.unsplash.com/photo-1612349317150-e413f6a5b16d?ixlib=rb-1.2.1&auto=format&fit=crop&w=400&q=80',
          rating: 4.8,
          fee: 1200,
          avgConsultationTime: 20,
          description: 'Expert in cardiovascular diseases with 15 years of experience.',
          availableDates: ['Today', 'Tomorrow', 'Oct 12'],
          availableTimes: ['09:00 AM', '10:30 AM', '11:45 AM', '02:15 PM', '03:30 PM', '04:45 PM']
        },
        {
          name: 'Dr. Swati Kumari',
          specialty: 'neurology',
          location: 'north',
          availability: 'week',
          image: 'https://avatars.githubusercontent.com/u/99734340?v=4',
          rating: 4.9,
          fee: 1500,
          avgConsultationTime: 25,
          description: 'Specialized in neurological disorders and treatment.',
          availableDates: ['Tomorrow', 'Oct 12', 'Oct 13'],
          availableTimes: ['10:00 AM', '11:30 AM', '01:15 PM', '03:30 PM', '04:45 PM']
        },
        {
          name: 'Dr. Chunni Lal',
          specialty: 'pediatrics',
          location: 'south',
          availability: 'next-week',
          image: 'https://images.unsplash.com/photo-1594824947933-d0501ba2fe65?ixlib=rb-1.2.1&auto=format&fit=crop&w=400&q=80',
          rating: 4.7,
          fee: 1000,
          avgConsultationTime: 15,
          description: 'Dedicated to children\'s health and wellness for over 10 years.',
          availableDates: ['Oct 13', 'Oct 14', 'Oct 15'],
          availableTimes: ['09:30 AM', '11:00 AM', '02:00 PM', '03:15 PM', '04:30 PM']
        },
        {
          name: 'Dr. Robert Kumar',
          specialty: 'dermatology',
          location: 'east',
          availability: 'today',
          image: 'https://images.unsplash.com/photo-1622253692010-333f2da6031d?ixlib=rb-1.2.1&auto=format&fit=crop&w=400&q=80',
          rating: 4.6,
          fee: 900,
          avgConsultationTime: 12,
          description: 'Skin care specialist with expertise in cosmetic and medical dermatology.',
          availableDates: ['Today', 'Oct 12', 'Oct 14'],
          availableTimes: ['10:00 AM', '11:30 AM', '02:15 PM', '03:45 PM']
        },
        {
          name: 'Dr. Priya Sharma',
          specialty: 'orthopedics',
          location: 'main',
          availability: 'week',
          image: 'https://images.unsplash.com/photo-1551601651-2a8555f1a136?ixlib=rb-1.2.1&auto=format&fit=crop&w=400&q=80',
          rating: 4.8,
          fee: 1300,
          avgConsultationTime: 18,
          description: 'Orthopedic surgeon specializing in joint replacement and sports injuries.',
          availableDates: ['Tomorrow', 'Oct 13', 'Oct 15'],
          availableTimes: ['09:00 AM', '10:45 AM', '01:30 PM', '03:00 PM', '04:30 PM']
        }
      ];

      await Doctor.insertMany(doctors);
      console.log('✅ Seeded doctors collection');
    }
  } catch (error) {
    console.error('Error seeding doctors:', error);
  }
};

// Initialize database
db.on('connected', () => {
  console.log('✅ Connected to MongoDB');
  seedDoctorsAsync();
});

db.on('error', (err) => {
  console.error('MongoDB connection error:', err);
});

db.on('disconnected', () => {
  console.log('⚠️  Disconnected from MongoDB');
});

// ─── Export Models and Connection ─────────────────────────────────────────────
module.exports = {
  db,
  User,
  Doctor,
  Appointment,
  Prescription,
  Queue,
  VitalsHistory,
  MedicalRecord,
  Report,
  mongoose
};
