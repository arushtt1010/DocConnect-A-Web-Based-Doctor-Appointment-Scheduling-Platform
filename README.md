# DocConnect: A Web Based Doctor Appointment Scheduling Platform

A full-stack hospital appointment booking app with Node.js/Express backend and SQLite database.

## Project Structure

```
medicare/
├── server.js          # Express server with all API routes
├── db.js              # SQLite database setup + seeding
├── package.json
├── medicare.db        # Auto-created on first run
└── Doctor/
    ├── index.html     # Frontend SPA
    └── style.css
```

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Start the server
npm start

# 3. Open your browser
open http://localhost:3000
```

For development with auto-reload:
```bash
npm run dev
```

## API Reference

### Auth
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/auth/register` | Register new user |
| POST | `/api/auth/login` | Login user |
| POST | `/api/auth/logout` | Logout (requires token) |
| GET  | `/api/auth/me` | Get current user info |

**Auth token**: Pass `x-user-token` header for protected routes.

### Doctors
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/doctors` | List all doctors (filter: specialty, location, availability) |
| GET | `/api/doctors/:id` | Get single doctor |

### Appointments
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET  | `/api/appointments` | List user appointments (filter: status) |
| POST | `/api/appointments` | Book new appointment |
| PATCH | `/api/appointments/:id/cancel` | Cancel appointment |
| PATCH | `/api/appointments/:id/reschedule` | Reschedule appointment |

### Payments
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/payments` | Process payment for appointment |
| GET  | `/api/payments` | Get payment history |

### Prescriptions
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/prescriptions` | Get user prescriptions |

### Dashboard
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/dashboard/stats` | Get dashboard statistics |

## Example API Usage

```js
// Register
const res = await fetch('/api/auth/register', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ firstName: 'John', lastName: 'Doe', email: 'john@example.com', phone: '9876543210', password: 'secret123' })
});
const { token, user } = await res.json();

// Book appointment (with token)
await fetch('/api/appointments', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-user-token': token },
  body: JSON.stringify({ doctorId: 1, date: 'Today', time: '09:00 AM', reason: 'Chest pain', teleconsultation: false })
});
```

## Notes

- Passwords are hashed with **bcryptjs** (bcrypt)
- Sessions use a **random token** stored in the DB (stateless-friendly)
- In production, replace the payment simulation with **Razorpay** or **Stripe**
- The SQLite database file (`medicare.db`) is auto-created on first run
