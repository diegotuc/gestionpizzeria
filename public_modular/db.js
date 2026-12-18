
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

// =====================================
// CONFIGURACIÓN SQLITE
// =====================================

// Permite seleccionar una base aislada para pruebas.
const customDbPath = process.env.PIZZERIA_DB_PATH;

const dbPath = customDbPath
    ? path.resolve(customDbPath)
    : path.resolve(__dirname, '..', 'pizzeria_modular.db');

// No permitir que SQLite cree accidentalmente una
// base vacía por un error en la ruta seleccionada.
if (!fs.existsSync(dbPath)) {
    throw new Error(
        `La base de datos no existe: ${dbPath}`
    );
}

if (!fs.statSync(dbPath).isFile()) {
    throw new Error(
        `La ruta de SQLite no corresponde a un archivo: ${dbPath}`
    );
}

// =====================================
// CONEXIÓN COMPARTIDA
// =====================================

let resolveDbReady;
let rejectDbReady;

const dbReady = new Promise((resolve, reject) => {
    resolveDbReady = resolve;
    rejectDbReady = reject;
});

// Evitar rechazo no gestionado antes de que el servidor
// solicite explícitamente db.ready().
dbReady.catch(() => {});

const db = new sqlite3.Database(dbPath, error => {
    if (error) {
        console.error(
            'Error al conectar con SQLite:',
            error.message
        );

        rejectDbReady(error);
        return;
    }

    console.log('Conectado a SQLite:', dbPath);

    initializeSharedTables()
        .then(resolveDbReady)
        .catch(rejectDbReady);
});

// =====================================
// INICIALIZACIÓN DE TABLAS COMPARTIDAS
// =====================================

function run(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, error => {
            if (error) {
                reject(error);
                return;
            }

            resolve();
        });
    });
}

async function initializeSharedTables() {

    console.log('Creando tablas si no existen...');

    await run(`
        CREATE TABLE IF NOT EXISTS ventas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            fecha TEXT NOT NULL,
            total REAL NOT NULL,
            metodo_pago TEXT,
            cliente_id INTEGER,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    `);

    await run(`
        CREATE TABLE IF NOT EXISTS ventas_detalle (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            venta_id INTEGER,
            producto TEXT NOT NULL,
            cantidad INTEGER NOT NULL,
            precio_unitario REAL NOT NULL,
            subtotal REAL NOT NULL,
            FOREIGN KEY (venta_id) REFERENCES ventas(id)
        )
    `);

    console.log('✓ Tablas compartidas verificadas');
}

// =====================================
// DISPONIBILIDAD SQLITE
// =====================================

db.ready = function () {
    return dbReady;
};

module.exports = db;
