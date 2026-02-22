const express = require('express');
const bodyParser = require('body-parser');
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key'; // Change in production
const EMAIL_USER = process.env.EMAIL_USER; // Set env var
const EMAIL_PASS = process.env.EMAIL_PASS; // Set env var

// Ensure data directory exists
const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir);
}

const db = new Database(path.join(dataDir, 'fuel.db'));

app.use(cors());
app.use(bodyParser.json());
app.use(express.static('public'));

// Initialize Database
db.exec(`
  CREATE TABLE IF NOT EXISTS drivers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE
  );
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    driver_id INTEGER UNIQUE,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT DEFAULT 'driver',
    FOREIGN KEY(driver_id) REFERENCES drivers(id)
  );
  CREATE TABLE IF NOT EXISTS otp_codes (
    email TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    expires_at DATETIME NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fuel_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    driver_id INTEGER NOT NULL,
    amount_paid REAL NOT NULL,
    price_per_liter REAL NOT NULL,
    liters REAL NOT NULL,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(driver_id) REFERENCES drivers(id)
  );
  CREATE TABLE IF NOT EXISTS trips (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    driver_id INTEGER NOT NULL,
    distance_km REAL NOT NULL,
    avg_consumption REAL NOT NULL,
    calculated_cost REAL NOT NULL,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(driver_id) REFERENCES drivers(id)
  );
  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    payer_id INTEGER NOT NULL,
    payee_id INTEGER NOT NULL,
    amount REAL NOT NULL,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(payer_id) REFERENCES drivers(id),
    FOREIGN KEY(payee_id) REFERENCES drivers(id)
  );
  CREATE TABLE IF NOT EXISTS config (
    key TEXT PRIMARY KEY,
    value TEXT
  );
  CREATE TABLE IF NOT EXISTS tolls_topups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    driver_id INTEGER NOT NULL,
    amount REAL NOT NULL,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(driver_id) REFERENCES drivers(id)
  );
  CREATE TABLE IF NOT EXISTS tolls_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    driver_id INTEGER NOT NULL,
    amount REAL NOT NULL,
    description TEXT,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(driver_id) REFERENCES drivers(id)
  );
`);

// Migration: Check for email column in drivers table
try {
    const tableInfo = db.prepare("PRAGMA table_info(drivers)").all();
    const hasEmail = tableInfo.some(col => col.name === 'email');
    if (!hasEmail) {
        // SQLite: Cannot add UNIQUE column directly. Add column, then index.
        db.prepare("ALTER TABLE drivers ADD COLUMN email TEXT").run();
        db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_drivers_email ON drivers(email)").run();
        console.log("Migrated: Added email column and unique index to drivers table.");
    }
} catch (err) {
    console.error("Migration failed:", err);
}

// Migration: Add note column to trips table
try {
    const tripsInfo = db.prepare("PRAGMA table_info(trips)").all();
    const hasNote = tripsInfo.some(col => col.name === 'note');
    if (!hasNote) {
        db.prepare("ALTER TABLE trips ADD COLUMN note TEXT").run();
        console.log("Migrated: Added note column to trips table.");
    }
} catch (err) {
    console.error("Trips note migration failed:", err);
}

// --- Email Service ---
const sendEmail = async (to, subject, text, html) => {
    const smtpHost = getConfig('smtp_host');
    const smtpPort = getConfig('smtp_port');
    const smtpUser = getConfig('smtp_user');
    const smtpPass = getConfig('smtp_pass');

    let transportConfig = null;
    let fromEmail = null;

    if (smtpHost && smtpUser && smtpPass) {
        transportConfig = {
            host: smtpHost,
            port: parseInt(smtpPort) || 587,
            secure: parseInt(smtpPort) === 465,
            auth: {
                user: smtpUser,
                pass: smtpPass
            }
        };
        fromEmail = smtpUser;
    } else if (process.env.EMAIL_USER && process.env.EMAIL_PASS) {
        transportConfig = {
            service: 'gmail',
            auth: {
                user: process.env.EMAIL_USER,
                pass: process.env.EMAIL_PASS
            }
        };
        fromEmail = process.env.EMAIL_USER;
    }

    if (!transportConfig) {
        console.warn(`[Email Not Configured] No SMTP or ENV email settings found. Email not sent. To: ${to}, Subject: ${subject}, Text: ${text}`);
        return false;
    }

    try {
        const transporter = nodemailer.createTransport(transportConfig);
        await transporter.sendMail({ from: fromEmail, to, subject, text, html });
        console.log(`Email sent to ${to}`);
        return true;
    } catch (error) {
        console.error('Error sending email:', error);
        return false;
    }
};


// --- Middleware: Authenticate Token ---
const authenticateToken = (req, res, next) => {
    // Exempt auth routes
    if (req.path.startsWith('/api/auth')) return next();

    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) return res.sendStatus(401);

    jwt.verify(token, JWT_SECRET, (err, user) => {
        if (err) return res.sendStatus(403);
        req.user = user;
        next();
    });
};

// Apply Auth Middleware to all API routes except auth
app.use('/api', (req, res, next) => {
    if (req.path.startsWith('/auth')) return next();
    authenticateToken(req, res, next);
});


// Helper: Get Config (Avg Consumption)
const getConfig = (key, defaultVal) => {
    const row = db.prepare('SELECT value FROM config WHERE key = ?').get(key);
    return row ? row.value : defaultVal;
};

// Helper: Get Last Fuel Price
const getLastFuelPrice = () => {
    const row = db.prepare('SELECT price_per_liter FROM fuel_entries ORDER BY timestamp DESC LIMIT 1').get();
    return row ? row.price_per_liter : 0;
};

// --- AUTH API ---

// 1. Send OTP
app.post('/api/auth/send-otp', async (req, res) => {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email required' });

    // Check if email exists in drivers
    const driver = db.prepare('SELECT id FROM drivers WHERE email = ?').get(email);
    if (!driver) return res.status(404).json({ error: 'Email not found in drivers list. Contact admin.' });

    // Check if user already exists (for registration flow)
    // If just generic login with OTP, we can skip this check or handle differently.
    // For now, allow sending OTP even if user exists (could be for password reset or login)

    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = new Date(Date.now() + 10 * 60000).toISOString(); // 10 mins

    db.prepare('INSERT OR REPLACE INTO otp_codes (email, code, expires_at) VALUES (?, ?, ?)').run(email, code, expiresAt);

    const emailSent = await sendEmail(email, 'Your Verification Code', `Your OTP is: ${code}`);
    if (!emailSent) {
        return res.status(500).json({ error: 'Failed to send OTP email. Please check SMTP configuration.' });
    }
    res.json({ success: true, message: 'OTP sent' });
});

// 2. Verify OTP
app.post('/api/auth/verify-otp', (req, res) => {
    const { email, code } = req.body;
    if (!email || !code) return res.status(400).json({ error: 'Email and Code required' });

    const record = db.prepare('SELECT * FROM otp_codes WHERE email = ? AND code = ?').get(email, code);
    if (!record) return res.status(400).json({ error: 'Invalid OTP' });

    if (new Date(record.expires_at) < new Date()) {
        return res.status(400).json({ error: 'OTP expired' });
    }

    // OTP Valid
    // db.prepare('DELETE FROM otp_codes WHERE email = ?').run(email); // Optional: Delete after use
    res.json({ success: true });
});

// 3. Register (Set Password)
app.post('/api/auth/register', async (req, res) => {
    const { email, password, code } = req.body;

    // Verify OTP again to be safe
    const record = db.prepare('SELECT * FROM otp_codes WHERE email = ? AND code = ?').get(email, code);
    if (!record || new Date(record.expires_at) < new Date()) {
        return res.status(400).json({ error: 'Invalid or Expired Verification' });
    }

    const driver = db.prepare('SELECT id FROM drivers WHERE email = ?').get(email);
    if (!driver) return res.status(404).json({ error: 'Driver not found' });

    const existingUser = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existingUser) return res.status(400).json({ error: 'User already registered' });

    const hashedPassword = await bcrypt.hash(password, 10);

    try {
        const result = db.prepare('INSERT INTO users (driver_id, email, password_hash) VALUES (?, ?, ?)').run(driver.id, email, hashedPassword);
        db.prepare('DELETE FROM otp_codes WHERE email = ?').run(email); // Cleanup

        // Generate Token
        const token = jwt.sign({ id: result.lastInsertRowid, email, driverId: driver.id }, JWT_SECRET, { expiresIn: '30d' });

        res.json({ success: true, token, user: { id: result.lastInsertRowid, email, driverId: driver.id } });
    } catch (err) {
        res.status(500).json({ error: 'Registration failed ' + err.message });
    }
});

// 4. Login
app.post('/api/auth/login', async (req, res) => {
    const { email, password } = req.body;
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);

    if (!user) return res.status(400).json({ error: 'User not found' });

    const validInfo = await bcrypt.compare(password, user.password_hash);
    if (!validInfo) return res.status(400).json({ error: 'Invalid password' });

    const token = jwt.sign({ id: user.id, email: user.email, driverId: user.driver_id }, JWT_SECRET, { expiresIn: '30d' });
    res.json({ success: true, token, user: { id: user.id, email: user.email, driverId: user.driver_id } });
});

// Admin: Update Driver Email (Temporary helper)
// app.post('/api/admin/update-driver-email', (req, res) => {
//     const { driverId, email } = req.body;
//     db.prepare('UPDATE drivers SET email = ? WHERE id = ?').run(email, driverId);
//     res.json({ success: true });
// });


// API: Drivers
app.get('/api/drivers', (req, res) => {
    const drivers = db.prepare('SELECT * FROM drivers').all();
    res.json(drivers);
});

app.post('/api/drivers', (req, res) => {
    const { name, email } = req.body;
    if (!name) return res.status(400).json({ error: 'Name required' });
    try {
        const result = db.prepare('INSERT INTO drivers (name, email) VALUES (?, ?)').run(name, email || null);
        res.json({ id: result.lastInsertRowid, name, email });
    } catch (err) {
        res.status(400).json({ error: 'Error creating driver. Email must be unique.' });
    }
});

// Helper: Get Paginated Data
const getPaginatedData = (query, countQuery, params = [], page = 1, limit = 50) => {
    const offset = (page - 1) * limit;
    const total = db.prepare(countQuery).get(params).total;
    const totalPages = Math.ceil(total / limit);
    const data = db.prepare(query + ` LIMIT ? OFFSET ?`).all([...params, limit, offset]);
    return {
        data,
        pagination: {
            total,
            page: parseInt(page),
            limit: parseInt(limit),
            totalPages
        }
    };
};

// API: Get Driver Trips
app.get('/api/drivers/:driverId/trips', (req, res) => {
    const { driverId } = req.params;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;

    const countQuery = 'SELECT COUNT(*) as total FROM trips WHERE driver_id = ?';
    const query = `
        SELECT 
            id,
            distance_km,
            avg_consumption,
            timestamp,
            note
        FROM trips 
        WHERE driver_id = ?
        ORDER BY id DESC
    `;

    const result = getPaginatedData(query, countQuery, [driverId], page, limit);

    // Calculate cost for each trip based on fuel price at that time
    result.data = result.data.map(trip => {
        const litersUsed = (trip.distance_km * trip.avg_consumption) / 100;

        let fuelPrice = db.prepare(`
            SELECT price_per_liter 
            FROM fuel_entries 
            WHERE timestamp <= ?
            ORDER BY timestamp DESC 
            LIMIT 1
        `).get(trip.timestamp);

        if (!fuelPrice) {
            fuelPrice = db.prepare(`
                SELECT price_per_liter
                FROM fuel_entries
                ORDER BY timestamp ASC
                LIMIT 1
            `).get();
        }

        const pricePerLiter = fuelPrice ? fuelPrice.price_per_liter : 0;
        const cost = litersUsed * pricePerLiter;

        return {
            ...trip,
            liters_used: litersUsed,
            price_per_liter: pricePerLiter,
            cost: cost
        };
    });

    res.json(result);
});

// API: Config
app.get('/api/config', (req, res) => {
    const avgConsumption = getConfig('avg_consumption', '');
    const currency = getConfig('currency', 'USD');
    const carMeter = getConfig('car_meter', '0');

    // SMTP (mask password)
    const smtpHost = getConfig('smtp_host', '');
    const smtpPort = getConfig('smtp_port', '');
    const smtpUser = getConfig('smtp_user', '');

    res.json({
        avg_consumption: parseFloat(avgConsumption) || 10,
        currency,
        car_meter: parseFloat(carMeter),
        smtp_host: smtpHost,
        smtp_port: smtpPort,
        smtp_user: smtpUser
    });
});

app.post('/api/config', (req, res) => {
    const { avg_consumption, currency, car_meter, smtp_host, smtp_port, smtp_user, smtp_pass } = req.body;
    console.log('[Config Save] Received body keys:', Object.keys(req.body), '| smtp_host:', smtp_host, '| smtp_port:', smtp_port, '| smtp_user:', smtp_user, '| smtp_pass:', smtp_pass ? '(set)' : '(empty)');

    try {
        if (avg_consumption) db.prepare('INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)').run('avg_consumption', String(avg_consumption));
        if (currency) db.prepare('INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)').run('currency', String(currency).toUpperCase());
        if (car_meter !== undefined) db.prepare('INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)').run('car_meter', String(car_meter));

        // SMTP Config
        if (smtp_host !== undefined) db.prepare('INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)').run('smtp_host', String(smtp_host));
        if (smtp_port !== undefined) db.prepare('INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)').run('smtp_port', String(smtp_port));
        if (smtp_user !== undefined) db.prepare('INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)').run('smtp_user', String(smtp_user));
        if (smtp_pass !== undefined && smtp_pass !== '') db.prepare('INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)').run('smtp_pass', String(smtp_pass));

        res.json({ success: true });
    } catch (err) {
        console.error('[Config Save] Error saving config:', err);
        res.status(500).json({ error: 'Failed to save configuration: ' + err.message });
    }
});

// API: Test SMTP Connection
app.post('/api/config/test-smtp', async (req, res) => {
    const { smtp_host, smtp_port, smtp_user, smtp_pass } = req.body;

    // Use provided values, falling back to saved config for missing fields
    const host = smtp_host || getConfig('smtp_host');
    const port = parseInt(smtp_port || getConfig('smtp_port')) || 587;
    const user = smtp_user || getConfig('smtp_user');
    // For password: use provided value, or fall back to saved if blank (user may not re-enter it)
    const pass = (smtp_pass !== undefined && smtp_pass !== '') ? smtp_pass : getConfig('smtp_pass');

    if (!host || !user || !pass) {
        return res.status(400).json({ error: 'SMTP host, user, and password are required.' });
    }

    const transportConfig = {
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 10000
    };

    try {
        const transporter = nodemailer.createTransport(transportConfig);
        await transporter.verify();
        console.log(`[SMTP Test] Connection to ${host}:${port} successful.`);
        res.json({ success: true, message: `SMTP connection to ${host}:${port} verified successfully.` });
    } catch (error) {
        console.error('[SMTP Test] Connection failed:', error.message);
        res.status(400).json({ error: `SMTP test failed: ${error.message}` });
    }
});

// API: Tolls
app.get('/api/tolls', (req, res) => {
    // Calculate Card Balance
    const topups = db.prepare('SELECT SUM(amount) as total FROM tolls_topups').get().total || 0;
    const usage = db.prepare('SELECT SUM(amount) as total FROM tolls_usage').get().total || 0;
    const balance = topups - usage;

    res.json({ balance, topups, usage });
});

app.post('/api/tolls/topup', (req, res) => {
    const { driver_id, amount, date } = req.body;
    if (!driver_id || !amount) return res.status(400).json({ error: 'Missing fields' });
    const timestamp = date || new Date().toISOString();
    const result = db.prepare('INSERT INTO tolls_topups (driver_id, amount, timestamp) VALUES (?, ?, ?)').run(driver_id, amount, timestamp);
    res.json({ id: result.lastInsertRowid });
});

app.post('/api/tolls/usage', (req, res) => {
    const { driver_id, amount, description, date } = req.body;
    if (!driver_id || !amount) return res.status(400).json({ error: 'Missing fields' });
    const timestamp = date || new Date().toISOString();
    const result = db.prepare('INSERT INTO tolls_usage (driver_id, amount, description, timestamp) VALUES (?, ?, ?, ?)').run(driver_id, amount, description || '', timestamp);
    res.json({ id: result.lastInsertRowid });
});

// API: Fuel Entries
app.get('/api/fuel', (req, res) => {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;

    const countQuery = 'SELECT COUNT(*) as total FROM fuel_entries';
    const query = `
    SELECT f.*, d.name as driver_name 
    FROM fuel_entries f 
    JOIN drivers d ON f.driver_id = d.id 
    ORDER BY f.id DESC
  `;

    const result = getPaginatedData(query, countQuery, [], page, limit);
    res.json(result);
});

app.get('/api/fuel-status', (req, res) => {
    const totalPaid = db.prepare('SELECT COALESCE(SUM(amount_paid), 0) as total FROM fuel_entries').get().total;
    const totalConsumed = db.prepare('SELECT COALESCE(SUM(calculated_cost), 0) as total FROM trips').get().total;
    const balance = totalPaid - totalConsumed;
    const lastPrice = getLastFuelPrice();
    const avgConsumption = parseFloat(getConfig('avg_consumption', '10'));

    let rangeKm = 0;
    if (lastPrice > 0 && avgConsumption > 0) {
        const remainingLiters = balance / lastPrice;
        rangeKm = (remainingLiters / avgConsumption) * 100;
    }

    res.json({ balance, last_price: lastPrice, range_km: Math.max(rangeKm, 0) });
});

app.post('/api/fuel', (req, res) => {
    const { driver_id, amount_paid, price_per_liter, liters, date } = req.body;
    if (!driver_id || !amount_paid || !price_per_liter || !liters) {
        return res.status(400).json({ error: 'Missing fields' });
    }
    const timestamp = date || new Date().toISOString();
    const result = db.prepare(`
    INSERT INTO fuel_entries (driver_id, amount_paid, price_per_liter, liters, timestamp) 
    VALUES (?, ?, ?, ?, ?)
  `).run(driver_id, amount_paid, price_per_liter, liters, timestamp);
    res.json({ id: result.lastInsertRowid });
});

// API: Trips
app.get('/api/trips', (req, res) => {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;

    const countQuery = 'SELECT COUNT(*) as total FROM trips';
    const query = `
    SELECT t.*, d.name as driver_name 
    FROM trips t 
    JOIN drivers d ON t.driver_id = d.id 
    ORDER BY t.id DESC
  `;

    const result = getPaginatedData(query, countQuery, [], page, limit);
    res.json(result);
});

app.post('/api/trips', (req, res) => {
    const { driver_id, distance_km, avg_consumption, date, note } = req.body;
    if (!driver_id || !distance_km) return res.status(400).json({ error: 'Missing fields' });

    // Use provided consumption or fallback to default
    const consumptionVal = avg_consumption ? parseFloat(avg_consumption) : parseFloat(getConfig('avg_consumption', '10'));
    const lastPrice = getLastFuelPrice();
    const timestamp = date || new Date().toISOString();
    const noteVal = (note != null && String(note).trim() !== '') ? String(note).trim() : null;

    // Cost = (Distance / 100) * AvgConsumption * Price
    const calculated_cost = (distance_km / 100) * consumptionVal * lastPrice;

    const result = db.prepare(`
    INSERT INTO trips (driver_id, distance_km, avg_consumption, calculated_cost, timestamp, note) 
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(driver_id, distance_km, consumptionVal, calculated_cost, timestamp, noteVal);

    // Increment car meter by distance
    const currentMeter = parseFloat(getConfig('car_meter', '0'));
    const newMeter = currentMeter + parseFloat(distance_km);
    db.prepare('INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)').run('car_meter', newMeter.toString());

    res.json({
        id: result.lastInsertRowid,
        calculated_cost,
        used_params: { consumptionVal, lastPrice },
        car_meter: newMeter
    });
});

// API: Cash Payments
app.get('/api/payments', (req, res) => {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;

    const countQuery = 'SELECT COUNT(*) as total FROM payments';
    const query = `
    SELECT p.*, d1.name as payer_name, d2.name as payee_name
    FROM payments p
    JOIN drivers d1 ON p.payer_id = d1.id
    JOIN drivers d2 ON p.payee_id = d2.id
    ORDER BY p.id DESC
  `;

    const result = getPaginatedData(query, countQuery, [], page, limit);
    res.json(result);
});

app.post('/api/payments', (req, res) => {
    const { payer_id, payee_id, amount, date } = req.body;
    if (!payer_id || !payee_id || !amount) return res.status(400).json({ error: 'Missing fields' });

    const timestamp = date || new Date().toISOString();
    const result = db.prepare(`
    INSERT INTO payments (payer_id, payee_id, amount, timestamp)
    VALUES (?, ?, ?, ?)
  `).run(payer_id, payee_id, amount, timestamp);

    res.json({ id: result.lastInsertRowid });
});

// API: Delete Endpoints
app.delete('/api/drivers/:id', (req, res) => {
    const { id } = req.params;
    // Note: This might fail if foreign keys exist and cascade is not set. 
    // Ideally we should delete related data first or use cascade.
    // For now we try simple delete.
    try {
        db.prepare('DELETE FROM drivers WHERE id = ?').run(id);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Cannot delete driver with existing records' });
    }
});

app.delete('/api/trips/:id', (req, res) => {
    // Get the trip's distance before deleting
    const trip = db.prepare('SELECT distance_km FROM trips WHERE id = ?').get(req.params.id);
    if (trip) {
        // Decrement car meter by the deleted trip's distance
        const currentMeter = parseFloat(getConfig('car_meter', '0'));
        const newMeter = currentMeter - parseFloat(trip.distance_km);
        db.prepare('INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)').run('car_meter', newMeter.toString());
    }
    db.prepare('DELETE FROM trips WHERE id = ?').run(req.params.id);
    res.json({ success: true });
});

app.delete('/api/fuel/:id', (req, res) => {
    db.prepare('DELETE FROM fuel_entries WHERE id = ?').run(req.params.id);
    res.json({ success: true });
});

app.delete('/api/tolls/topups/:id', (req, res) => {
    db.prepare('DELETE FROM tolls_topups WHERE id = ?').run(req.params.id);
    res.json({ success: true });
});

app.delete('/api/tolls/usage/:id', (req, res) => {
    db.prepare('DELETE FROM tolls_usage WHERE id = ?').run(req.params.id);
    res.json({ success: true });
});

// API: Tolls List - Topups
app.get('/api/tolls/topups', (req, res) => {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;

    const countQuery = 'SELECT COUNT(*) as total FROM tolls_topups';
    const query = `
        SELECT t.*, d.name as driver_name 
        FROM tolls_topups t 
        JOIN drivers d ON t.driver_id = d.id 
        ORDER BY t.id DESC
    `;

    const result = getPaginatedData(query, countQuery, [], page, limit);
    res.json(result);
});

// API: Tolls List - Usage
app.get('/api/tolls/usage', (req, res) => {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;

    const countQuery = 'SELECT COUNT(*) as total FROM tolls_usage';
    const query = `
        SELECT t.*, d.name as driver_name 
        FROM tolls_usage t 
        JOIN drivers d ON t.driver_id = d.id 
        ORDER BY t.id DESC
    `;

    const result = getPaginatedData(query, countQuery, [], page, limit);
    res.json(result);
});

// Helper: Calculate Balances
app.get('/api/summary', (req, res) => {
    const drivers = db.prepare('SELECT id, name FROM drivers').all();
    const balances = {};

    drivers.forEach(d => balances[d.id] = { driver_id: d.id, name: d.name, balance: 0, paid: 0, consumed: 0 });

    // 1. Credit for Fuel Paid
    const fuel = db.prepare('SELECT driver_id, amount_paid FROM fuel_entries').all();
    fuel.forEach(f => {
        if (balances[f.driver_id]) {
            balances[f.driver_id].balance += f.amount_paid;
            balances[f.driver_id].paid += f.amount_paid;
        }
    });

    // 2. Debit for Trips (Consumption)
    const trips = db.prepare('SELECT driver_id, calculated_cost FROM trips').all();
    trips.forEach(t => {
        if (balances[t.driver_id]) {
            balances[t.driver_id].balance -= t.calculated_cost;
            balances[t.driver_id].consumed += t.calculated_cost;
        }
    });

    // 3. Adjust for Cash Payments
    // Payer (settling debt) -> Balance increases (moves from negative to zero)
    // Payee (getting paid back) -> Balance decreases (moves from positive to zero)
    const payments = db.prepare('SELECT payer_id, payee_id, amount FROM payments').all();
    payments.forEach(p => {
        if (balances[p.payer_id]) {
            balances[p.payer_id].balance += p.amount; // Payer "paid", so their credit increases/debt decreases
        }
        if (balances[p.payee_id]) {
            balances[p.payee_id].balance -= p.amount; // Payee "received", so their credit used up/balance normalization
        }
    });

    // 4. Adjust for Tolls
    // Top-up: Driver PAID money into the system (Credit +)
    const topups = db.prepare('SELECT driver_id, amount FROM tolls_topups').all();
    topups.forEach(t => {
        if (balances[t.driver_id]) {
            balances[t.driver_id].balance += t.amount;
            balances[t.driver_id].paid += t.amount;
        }
    });

    // Usage: Driver USED money from the system (Debit -)
    const usage = db.prepare('SELECT driver_id, amount FROM tolls_usage').all();
    usage.forEach(u => {
        if (balances[u.driver_id]) {
            balances[u.driver_id].balance -= u.amount;
            balances[u.driver_id].consumed += u.amount; // Count as consumption
        }
    });

    res.json(Object.values(balances));
});

// API: Reports
app.get('/api/reports', (req, res) => {
    // Generate a simple report
    const drivers = db.prepare('SELECT * FROM drivers').all();
    const reportData = drivers.map(d => {
        const totalFuel = db.prepare('SELECT SUM(amount_paid) as total FROM fuel_entries WHERE driver_id = ?').get(d.id).total || 0;
        const totalTrips = db.prepare('SELECT SUM(distance_km) as distance, SUM(calculated_cost) as cost FROM trips WHERE driver_id = ?').get(d.id);
        const totalTolls = db.prepare('SELECT SUM(amount) as total FROM tolls_usage WHERE driver_id = ?').get(d.id).total || 0;

        return {
            driver: d.name,
            total_fuel_paid: totalFuel,
            total_trip_cost: totalTrips.cost || 0,
            total_distance: totalTrips.distance || 0,
            total_tolls_used: totalTolls
        };
    });

    res.json(reportData);
});

app.post('/api/reports/email', async (req, res) => {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email required' });

    // Re-use logic from /api/reports
    const drivers = db.prepare('SELECT * FROM drivers').all();
    let htmlContent = '<h1>Fuel Meter Report</h1><table border="1" cellpadding="5"><tr><th>Driver</th><th>Fuel Paid</th><th>Trip Cost</th><th>Distance</th><th>Tolls Used</th></tr>';

    drivers.forEach(d => {
        const totalFuel = db.prepare('SELECT SUM(amount_paid) as total FROM fuel_entries WHERE driver_id = ?').get(d.id).total || 0;
        const totalTrips = db.prepare('SELECT SUM(distance_km) as distance, SUM(calculated_cost) as cost FROM trips WHERE driver_id = ?').get(d.id);
        const totalTolls = db.prepare('SELECT SUM(amount) as total FROM tolls_usage WHERE driver_id = ?').get(d.id).total || 0;

        htmlContent += `<tr>
            <td>${d.name}</td>
            <td>${totalFuel.toFixed(2)}</td>
            <td>${(totalTrips.cost || 0).toFixed(2)}</td>
            <td>${(totalTrips.distance || 0).toFixed(2)}</td>
            <td>${totalTolls.toFixed(2)}</td>
        </tr>`;
    });
    htmlContent += '</table>';

    const sent = await sendEmail(email, 'Fuel Meter Monthly Report', 'Please see attached HTML.', htmlContent);
    if (sent) {
        res.json({ success: true, message: 'Report email sent' });
    } else {
        res.status(500).json({ error: 'Failed to send email' });
    }
});


app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});

