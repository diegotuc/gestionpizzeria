
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

// =====================================
// CONFIGURACIÓN DE LA BASE DE DATOS
// =====================================

// Permite seleccionar una base aislada para pruebas.
const customDbPath = process.env.PIZZERIA_DB_PATH;

const dbPath = customDbPath
    ? path.resolve(customDbPath)
    : path.resolve(__dirname, '..', 'pizzeria_modular.db');

// Evita que SQLite cree accidentalmente
// una base vacía por un error en la ruta.
if (!fs.existsSync(dbPath)) {
    throw new Error(`La base de datos no existe: ${dbPath}`);
}

if (!fs.statSync(dbPath).isFile()) {
    throw new Error(
        `La ruta de SQLite no corresponde a un archivo: ${dbPath}`
    );
}

// =====================================
// PROMESA DE INICIALIZACIÓN COMPARTIDA
// =====================================

let resolveDbReady;
let rejectDbReady;

const dbReady = new Promise((resolve, reject) => {
    resolveDbReady = resolve;
    rejectDbReady = reject;
});

dbReady.catch(() => {});

// =====================================
// CONEXIÓN COMPARTIDA
// =====================================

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

// Tiempo máximo de espera ante bloqueos de SQLite.
db.configure('busyTimeout', 5000);

// =====================================
// UTILIDADES DE CONEXIÓN COMPARTIDA
// =====================================

function run(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function (error) {
            if (error) {
                reject(error);
                return;
            }

            resolve({
                lastID: this.lastID,
                changes: this.changes
            });
        });
    });
}

// =====================================
// INICIALIZACIÓN DE TABLAS COMPARTIDAS
// =====================================

async function initializeSharedTables() {
    console.log('Creando tablas si no existen...');

    await run(`
        CREATE TABLE IF NOT EXISTS ventas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            cliente TEXT,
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
// COORDINADOR TRANSACCIONAL
// =====================================

// Conexión independiente para operaciones
// que requieren atomicidad entre varios módulos.

let transactionDb = null;

let transactionClosing = false;
let transactionUnusable = false;

let transactionQueue = Promise.resolve();
let transactionClosePromise = null;

// =====================================
// PROMESA DE INICIALIZACIÓN TRANSACCIONAL
// =====================================

let resolveTransactionsReady;
let rejectTransactionsReady;

const transactionsReadyPromise = new Promise((resolve, reject) => {
    resolveTransactionsReady = resolve;
    rejectTransactionsReady = reject;
});

transactionsReadyPromise.catch(() => {});

// =====================================
// INICIALIZACIÓN DE CONEXIÓN TRANSACCIONAL
// =====================================

transactionDb = new sqlite3.Database(dbPath, error => {
    if (error) {
        transactionUnusable = true;

        console.error(
            'Error al conectar la base transaccional:',
            error.message
        );

        rejectTransactionsReady(error);
        return;
    }

    transactionDb.configure('busyTimeout', 5000);

    transactionDb.run(
        'PRAGMA foreign_keys = ON',
        errorPragma => {
            if (errorPragma) {
                transactionUnusable = true;

                console.error(
                    'Error configurando claves foráneas:',
                    errorPragma.message
                );

                rejectTransactionsReady(errorPragma);
                return;
            }

            console.log(
                '✓ Conexión transaccional disponible'
            );

            resolveTransactionsReady();
        }
    );
});

// =====================================
// UTILIDAD PARA EJECUTAR SQL EN TX
// =====================================

function transactionRun(connection, sql, params = []) {
    return new Promise((resolve, reject) => {
        connection.run(sql, params, function (error) {
            if (error) {
                reject(error);
                return;
            }

            resolve({
                lastID: this.lastID,
                changes: this.changes
            });
        });
    });
}

// =====================================
// COORDINADOR DE TRANSACCIONES
// =====================================

function withTransaction(callback) {

    if (typeof callback !== 'function') {
        return Promise.reject(
            new TypeError(
                'withTransaction requiere una función callback'
            )
        );
    }

    if (transactionClosing) {
        return Promise.reject(
            new Error(
                'El coordinador transaccional se está cerrando'
            )
        );
    }

    if (transactionUnusable) {
        return Promise.reject(
            new Error(
                'La conexión transaccional no está disponible'
            )
        );
    }

    // La operación ingresa en la cola y conserva su turno.
    const operation = transactionQueue.then(async () => {

        if (transactionUnusable || !transactionDb) {
            throw new Error(
                'La conexión transaccional no está disponible'
            );
        }

        let transactionStarted = false;

        try {

            // Espera la inicialización completa.
            await transactionsReadyPromise;

            // Reserva el bloqueo de escritura desde el comienzo.
            await transactionRun(
                transactionDb,
                'BEGIN IMMEDIATE'
            );

            transactionStarted = true;

            // El callback debe utilizar exclusivamente
            // la conexión recibida.
            const result = await callback(transactionDb);

            await transactionRun(
                transactionDb,
                'COMMIT'
            );

            transactionStarted = false;

            return result;

        } catch (originalError) {

            // Normaliza posibles errores que no sean objetos Error.
            const error = originalError instanceof Error
                ? originalError
                : new Error(String(originalError));

            if (transactionStarted) {

                try {

                    await transactionRun(
                        transactionDb,
                        'ROLLBACK'
                    );

                    transactionStarted = false;

                } catch (rollbackError) {

                    // Un rollback fallido deja la conexión
                    // en un estado que no podemos garantizar.
                    transactionUnusable = true;

                    console.error(
                        'ERROR CRÍTICO: falló el ROLLBACK:',
                        rollbackError.message
                    );

                    // Conserva el error original y adjunta
                    // información adicional sobre el rollback.
                    try {
                        error.rollbackError = rollbackError;
                    } catch (attachmentError) {
                        console.error(
                            'No se pudo adjuntar el error de ROLLBACK:',
                            attachmentError.message
                        );
                    }
                }
            }

            throw error;
        }
    });

    // Un error individual no debe romper la cola.
    transactionQueue = operation.catch(() => {});

    return operation;
}

// =====================================
// DISPONIBILIDAD DEL COORDINADOR
// =====================================

function transactionsReady() {

    if (transactionClosing) {
        return Promise.reject(
            new Error(
                'El coordinador transaccional se está cerrando'
            )
        );
    }

    if (transactionUnusable) {
        return Promise.reject(
            new Error(
                'La conexión transaccional no está disponible'
            )
        );
    }

    return transactionsReadyPromise;
}

// =====================================
// CIERRE DE CONEXIÓN TRANSACCIONAL
// =====================================

function closeTransactions() {

    if (transactionClosePromise) {
        return transactionClosePromise;
    }

    // Impide aceptar nuevas operaciones.
    transactionClosing = true;

    transactionClosePromise = (async () => {

        // Espera las operaciones que ya ingresaron en la cola.
        await transactionQueue;

        // Espera la inicialización de la conexión.
        try {
            await transactionsReadyPromise;
        } catch (error) {
            // Aunque falle la inicialización,
            // intentamos cerrar la conexión.
        }

        if (!transactionDb) {
            return;
        }

        const connectionToClose = transactionDb;

        transactionDb = null;

        await new Promise((resolve, reject) => {
            connectionToClose.close(error => {

                if (error) {
                    transactionUnusable = true;
                    reject(error);
                    return;
                }

                console.log(
                    '✓ Conexión transaccional cerrada'
                );

                resolve();
            });
        });

    })();

    return transactionClosePromise;
}

// =====================================
// API PÚBLICA
// =====================================

// Conservamos la conexión compartida original.
// Los módulos existentes mantienen su API.

db.ready = function () {
    return dbReady;
};

// Nueva API transaccional.
db.transactionsReady = transactionsReady;
db.withTransaction = withTransaction;
db.closeTransactions = closeTransactions;

module.exports = db;
