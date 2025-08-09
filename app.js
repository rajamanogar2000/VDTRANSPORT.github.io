const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const bodyParser = require('body-parser');
const json2csv = require('json2csv').Parser;
const xl = require('excel4node');
const moment = require('moment');
const path = require('path');
const nodemailer = require('nodemailer');

const app = express();
const port = 5000;

// Set up view engine and middleware first
app.set('view engine', 'ejs');
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());
app.use(express.static('public'));

// Email configuration
const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: 'your-email@gmail.com', // Replace with your email
        pass: 'your-app-password' // Replace with your app password
    }
});

// SQLite Database Setup
const db = new sqlite3.Database('vdtransport.db', sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE, (err) => {
    if (err) {
        console.error('Error opening database:', err);
        process.exit(1); // Exit if we can't open the database
    } else {
        console.log('Connected to SQLite database');
        // Enable foreign keys
        db.run('PRAGMA foreign_keys = ON');
        
        // Create vehicles table
        db.run(`CREATE TABLE IF NOT EXISTS vehicles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            vehicleNumber TEXT UNIQUE,
            model TEXT,
            status TEXT DEFAULT 'active',
            fitnessUpto DATE,
            insuranceUpto DATE,
            taxUpto DATE,
            lastNotificationSent DATE
        )`, (err) => {
            if (err) {
                console.error('Error creating vehicles table:', err);
            } else {
                console.log('Vehicles table ready');
            }
        });
        
        // Create vehicle_records table with vehicle reference
        db.run(`CREATE TABLE IF NOT EXISTS vehicle_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            vehicleId INTEGER,
            date TEXT,
            startKm REAL,
            closeKm REAL,
            startTime TEXT,
            closingTime TEXT,
            customerName TEXT,
            driverName TEXT,
            FOREIGN KEY(vehicleId) REFERENCES vehicles(id)
        )`, (err) => {
            if (err) {
                console.error('Error creating vehicle_records table:', err);
            } else {
                console.log('Vehicle records table ready');
            }
        });
    }
});

// Routes start here

// Redirect /fleet to home page
app.get('/fleet', (req, res) => {
    res.redirect('/#fleet');
});

// Edit vehicle route
app.post('/fleet/edit/:id', (req, res) => {
    const vehicleId = req.params.id;
    const { vehicleNumber, model, fitnessUpto, insuranceUpto, taxUpto, status } = req.body;

    const sql = `
        UPDATE vehicles 
        SET vehicleNumber = ?,
            model = ?,
            fitnessUpto = ?,
            insuranceUpto = ?,
            taxUpto = ?,
            status = ?
        WHERE id = ?
    `;

    db.run(sql, [vehicleNumber, model, fitnessUpto, insuranceUpto, taxUpto, status, vehicleId], (err) => {
        if (err) {
            console.error('Error updating vehicle:', err);
            res.status(500).send('Error updating vehicle');
        } else {
            res.redirect('/#fleet');
        }
    });
});

app.post('/fleet/add', requireLogin, (req, res) => {
    const { vehicleNumber, model } = req.body;
    db.run('INSERT INTO vehicles (vehicleNumber, model) VALUES (?, ?)',
        [vehicleNumber, model],
        (err) => {
            if (err) {
                console.error('Error adding vehicle:', err);
                res.status(500).send('Error adding vehicle');
            } else {
                res.redirect('/fleet');
            }
        }
    );
});

app.get('/', (req, res) => {
    try {
        // Initialize empty arrays for data
        let vehicles = [];
        let records = [];
        let error = null;
        const monthFilter = req.query.month; // Get month filter from query params

        // First get all vehicles with their document validity
        db.all(`SELECT *, 
            CASE 
                WHEN date('now') > fitnessUpto OR date('now') > insuranceUpto OR date('now') > taxUpto 
                THEN 'inactive' 
                ELSE status 
            END as status
            FROM vehicles ORDER BY vehicleNumber`, [], (err, vehicleResults) => {
        if (err) {
            console.error('Error retrieving vehicles:', err);
            vehicles = [];
            error = 'Error loading vehicles';
        } else {
            vehicles = vehicleResults;
        }

        // Then get all records with vehicle information
        const baseQuery = `
            SELECT 
                vr.*,
                v.vehicleNumber,
                v.model
            FROM vehicle_records vr 
            LEFT JOIN vehicles v ON vr.vehicleId = v.id`;

        const whereClause = monthFilter ? 
            ` WHERE strftime('%Y-%m', vr.date) = ?` : 
            '';

        const query = baseQuery + whereClause + ` ORDER BY vr.date DESC, vr.startTime DESC`;
        const params = monthFilter ? [monthFilter] : [];

        db.all(query, params, (err, recordResults) => {
            if (err) {
                console.error('Error retrieving records:', err);
                records = [];
            } else {
                records = recordResults || [];
                
                // Calculate total hours for each record
                records.forEach(record => {
                    if (record.startTime && record.closingTime) {
                        const startTime = moment(record.startTime, 'HH:mm');
                        const closingTime = moment(record.closingTime, 'HH:mm');
                        let duration = moment.duration(closingTime.diff(startTime));
                        if (duration.asHours() < 0) {
                            duration = moment.duration(closingTime.add(1, 'day').diff(startTime));
                        }
                        record.totalHours = duration.asHours().toFixed(2);
                    } else {
                        record.totalHours = '0.00';
                    }
                });
            }

            // Render the page with whatever data we have
            res.render('index', { 
                records: records || [], 
                vehicles: vehicles || [], 
                moment,
                error: err ? 'Error loading some data' : null,
                filter: monthFilter // Pass the month filter to the template
            });
        });
    });
    } catch (error) {
        console.error('Error in root route:', error);
        res.status(500).render('index', { 
            records: [], 
            vehicles: [], 
            moment,
            error: 'An error occurred while loading the data'
        });
    }
});

app.post('/add', requireLogin, (req, res) => {
    // Validate required fields
    const requiredFields = ['vehicleId', 'date', 'startKm', 'closeKm', 'startTime', 'closingTime', 'customerName', 'driverName'];
    const missingFields = requiredFields.filter(field => !req.body[field]);
    
    if (missingFields.length > 0) {
        return res.status(400).send(`Missing required fields: ${missingFields.join(', ')}`);
    }

    const sql = `INSERT INTO vehicle_records (vehicleId, date, startKm, closeKm, startTime, closingTime, customerName, driverName)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
    const params = [
        req.body.vehicleId,
        req.body.date,
        parseFloat(req.body.startKm),
        parseFloat(req.body.closeKm),
        req.body.startTime,
        req.body.closingTime,
        req.body.customerName,
        req.body.driverName
    ];

    db.run(sql, params, (err) => {
        if (err) {
            console.error('Error saving record:', err);
            res.status(500).send('Error saving record');
        } else {
            res.redirect('/');
        }
    });
});

app.get('/export/:format', (req, res) => {
    db.all('SELECT * FROM vehicle_records', [], (err, records) => {
        if (err) {
            console.error('Error retrieving records:', err);
            res.status(500).send('Error exporting records');
            return;
        }
        const format = req.params.format;

        if (format === 'csv') {
            const fields = ['date', 'startKm', 'closeKm', 'startTime', 'closingTime', 'customerName', 'driverName'];
            const parser = new json2csv({ fields });
            const csv = parser.parse(records);
            
            res.header('Content-Type', 'text/csv');
            res.attachment('vehicle_records.csv');
            res.send(csv);
            return;
        } else if (format === 'excel') {
            const wb = new xl.Workbook();
            const ws = wb.addWorksheet('Vehicle Records');

            // Add headers
            const headers = ['Date', 'Start KM', 'Close KM', 'Start Time', 'Closing Time', 'Customer Name', 'Driver Name'];
            headers.forEach((header, i) => {
                ws.cell(1, i + 1).string(header);
            });

            // Add data
            records.forEach((record, i) => {
                ws.cell(i + 2, 1).date(record.date);
                ws.cell(i + 2, 2).number(record.startKm);
                ws.cell(i + 2, 3).number(record.closeKm);
                ws.cell(i + 2, 4).string(record.startTime);
                ws.cell(i + 2, 5).string(record.closingTime);
                ws.cell(i + 2, 6).string(record.customerName);
                ws.cell(i + 2, 7).string(record.driverName);
            });

            res.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            res.attachment('vehicle_records.xlsx');
            return wb.write('vehicle_records.xlsx', res);
        }
    });
});

app.listen(port, () => {
    console.log(`Server running at http://localhost:${port}`);
});

// Close database connection when the app is terminated
process.on('SIGINT', () => {
    db.close((err) => {
        if (err) {
            console.error('Error closing database:', err);
        } else {
            console.log('Database connection closed');
        }
        process.exit(0);
    });
});
