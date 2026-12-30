
const express = require('express');
const path = require('path');

const app = express();
const PORT = 3000;

// =====================================================
// DIRECTORIO RAÍZ DEL PROYECTO
// =====================================================

// db.js e Inventario deben resolver la misma base SQLite.
process.chdir(__dirname);

// =====================================================
// MIDDLEWARE
// =====================================================

app.use(express.json());

app.use(
    express.static(path.join(__dirname, 'public_modular'))
);

// =====================================================
// BASE DE DATOS
// =====================================================

const db = require('./public_modular/db');

app.locals.db = db;

// Promesa para ejecutar consultas de escritura.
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

// Promesa para consultar múltiples registros.
function all(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (error, rows) => {
            if (error) {
                reject(error);
                return;
            }

            resolve(rows);
        });
    });
}

// =====================================================
// VERIFICACIÓN Y MIGRACIONES
// =====================================================

async function getTableColumns(tableName) {
    const rows = await all(
        `PRAGMA table_info("${tableName}")`
    );

    if (rows.length === 0) {
        throw new Error(
            `No existe la tabla requerida: ${tableName}`
        );
    }

    return rows.map(column => column.name);
}

async function ensureColumn(tableName, columnName, definition) {
    const columns = await getTableColumns(tableName);

    if (columns.includes(columnName)) {
        console.log(
            `✓ Columna ${tableName}.${columnName} disponible`
        );
        return;
    }

    console.log(
        `Migración: agregando ${tableName}.${columnName}`
    );

    await run(
        `ALTER TABLE "${tableName}" ADD COLUMN "${columnName}" ${definition}`
    );

    console.log(
        `✓ Columna ${tableName}.${columnName} creada`
    );
}

// =====================================================
// INICIALIZACIÓN DE SQLITE
// =====================================================

async function initializeDatabase() {

    await db.ready();

    console.log('Inicializando base de datos...');

    // -------------------------------------------------
    // PRODUCTOS
    // -------------------------------------------------

    await run(`
        CREATE TABLE IF NOT EXISTS productos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nombre TEXT NOT NULL,
            precio REAL NOT NULL,
            stock REAL NOT NULL DEFAULT 0,
            activo INTEGER DEFAULT 1
        )
    `);

    // -------------------------------------------------
    // MOVIMIENTOS DE STOCK
    // -------------------------------------------------

    await run(`
        CREATE TABLE IF NOT EXISTS stock_movimientos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            producto_id INTEGER NOT NULL,
            tipo TEXT NOT NULL,
            cantidad REAL NOT NULL,
            motivo TEXT,
            fecha DATETIME DEFAULT CURRENT_TIMESTAMP,
            referencia_id INTEGER,
            usuario TEXT,
            stock_anterior REAL,
            stock_nuevo REAL,
            observacion TEXT,

            FOREIGN KEY(producto_id)
                REFERENCES productos(id)
        )
    `);

    // -------------------------------------------------
    // AUDITORÍA DE PRODUCTOS
    // -------------------------------------------------

    await run(`
        CREATE TABLE IF NOT EXISTS auditoria_productos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            producto_id INTEGER NOT NULL,
            accion TEXT NOT NULL,
            valor_anterior TEXT,
            valor_nuevo TEXT,
            fecha DATETIME DEFAULT CURRENT_TIMESTAMP,

            FOREIGN KEY(producto_id)
                REFERENCES productos(id)
        )
    `);

    // -------------------------------------------------
    // HISTORIAL DE ESTADOS DE PEDIDOS
    // -------------------------------------------------

    await run(`
        CREATE TABLE IF NOT EXISTS pedidos_estados (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            pedido_id INTEGER NOT NULL,
            estado TEXT NOT NULL,
            created_at DATETIME DEFAULT (
                datetime('now', 'localtime')
            )
        )
    `);

    // -------------------------------------------------
    // MIGRACIONES SLA DE PEDIDOS
    // -------------------------------------------------

    const columnasPedidos = [
        ['pendiente_at', 'DATETIME'],
        ['preparando_at', 'DATETIME'],
        ['listo_at', 'DATETIME'],
        ['entregado_at', 'DATETIME'],
        ['cancelado_at', 'DATETIME']
    ];

    for (const [nombre, definicion] of columnasPedidos) {
        await ensureColumn(
            'pedidos',
            nombre,
            definicion
        );
    }

    // -------------------------------------------------
    // VALIDACIÓN DE ESTRUCTURA DE INVENTARIO
    // -------------------------------------------------

    const columnasMovimientos = await getTableColumns(
        'stock_movimientos'
    );

    const movimientosRequeridos = [
        'producto_id',
        'tipo',
        'cantidad',
        'motivo',
        'fecha',
        'referencia_id',
        'usuario',
        'stock_anterior',
        'stock_nuevo',
        'observacion'
    ];

    const faltantes = movimientosRequeridos.filter(
        columna => !columnasMovimientos.includes(columna)
    );

    if (faltantes.length > 0) {
        throw new Error(
            'Estructura incompleta en stock_movimientos. ' +
            'Columnas faltantes: ' + faltantes.join(', ')
        );
    }

    console.log('✓ Estructura de Inventario verificada');
    console.log('✓ Base de datos inicializada correctamente');
}

// =====================================================
// RUTAS
// =====================================================

// Ventas (no tocar)
const ventasRoutes = require(
    './public_modular/modulos/ventas/ventas.routes'
);

app.use('/api/ventas', ventasRoutes);

// Caja
const cajaControlRoutes = require(
    './modulos/cajaControl/cajaControl.routes'
);

app.use('/api/caja', cajaControlRoutes);

// Inventario
const inventarioRoutes = require(
    './public_modular/modulos/inventario/inventario.routes'
);

app.use('/api/inventario', inventarioRoutes);

// Dashboard
const dashboardRoutes = require(
    './public_modular/modulos/dashboard/dashboard.routes'
);

app.use('/api/dashboard', dashboardRoutes);

// Reportes
const reportesRoutes = require(
    './public_modular/modulos/reportes/reportes.routes'
);

app.use('/api/reportes', reportesRoutes);

// Pedidos
const pedidosRoutes = require(
    './public_modular/modulos/pedidos/pedidos.routes'
);

app.use('/api/pedidos', pedidosRoutes);

// =====================================================
// TEST
// =====================================================

app.get('/api/test', (req, res) => {
    res.json({ ok: true });
});

// =====================================================
// CIERRE CONTROLADO DE SQLITE
// =====================================================

let server = null;
let shutdownPromise = null;
let databaseConnectionsClosePromise = null;
let sharedDbClosePromise = null;

function closeSharedDatabase() {

    if (sharedDbClosePromise) {
        return sharedDbClosePromise;
    }

    sharedDbClosePromise = new Promise((resolve, reject) => {

        db.close(error => {

            if (error) {
                reject(error);
                return;
            }

            console.log('Conexión compartida SQLite cerrada');
            resolve();
        });
    });

    return sharedDbClosePromise;
}


function closeDatabaseConnections() {
    if (databaseConnectionsClosePromise) {
        return databaseConnectionsClosePromise;
    }

    databaseConnectionsClosePromise = (async () => {

        const errors = [];

        // Primero cerrar Inventario.
        try {
            await inventarioRoutes.closeDatabase();

        } catch (error) {
            console.error(
                'Error cerrando SQLite de Inventario:',
                error.message
            );
            errors.push(error);
        }

        // Después cerrar el coordinador transaccional.
        try {
            await db.closeTransactions();

        } catch (error) {
            console.error(
                'Error cerrando el coordinador transaccional:',
                error.message
            );
            errors.push(error);
        }

        // Finalmente cerrar la conexión compartida.
        try {
            await closeSharedDatabase();

        } catch (error) {
            console.error(
                'Error cerrando SQLite compartida:',
                error.message
            );
            errors.push(error);
        }

        if (errors.length > 0) {
            throw new Error(
                'Una o más conexiones SQLite no pudieron cerrarse correctamente'
            );
        }
    })();

    return databaseConnectionsClosePromise;
}


// =====================================================
// APAGADO CONTROLADO DEL SERVIDOR
// =====================================================

function shutdown(signal) {

    if (shutdownPromise) {
        return shutdownPromise;
    }

    shutdownPromise = (async () => {

        console.log(
            `\nRecibida señal ${signal}. Cerrando servidor...`
        );

        try {

            // Dejar de aceptar solicitudes y esperar las activas.
            if (server && server.listening) {

                await new Promise((resolve, reject) => {

                    server.close(error => {

                        if (error) {
                            reject(error);
                            return;
                        }

                        resolve();
                    });
                });

                console.log('Servidor HTTP cerrado');
            }

            await closeDatabaseConnections();

            console.log('Cierre controlado completado');

        } catch (error) {

            console.error(
                'Error durante el cierre controlado:',
                error.message
            );

            process.exitCode = 1;
        }
    })();

    return shutdownPromise;
}

// =====================================================
// ARRANQUE CONTROLADO
// =====================================================


async function startServer() {

    try {

        // Inicializar la base compartida y sus migraciones.
        await initializeDatabase();

        // Esperar disponibilidad del coordinador transaccional.
        await db.transactionsReady();

        console.log(
            '✓ Coordinador transaccional disponible'
        );

        // Esperar disponibilidad real de Inventario.
        await inventarioRoutes.ready();

        console.log(
            '✓ Conexión transaccional de Inventario disponible'
        );

        // Iniciar HTTP únicamente cuando toda la infraestructura
        // necesaria esté disponible.
        server = app.listen(PORT);

        await new Promise((resolve, reject) => {

            server.once('listening', resolve);
            server.once('error', reject);
        });

        console.log(
            `Servidor corriendo en http://127.0.0.1:${PORT}`
        );

        server.on('error', error => {
            console.error(
                'Error del servidor HTTP:',
                error.message
            );
        });

        process.on('SIGINT', () => {
            shutdown('SIGINT');
        });

        process.on('SIGTERM', () => {
            shutdown('SIGTERM');
        });

    } catch (error) {

        console.error(
            'ERROR CRÍTICO DE INICIALIZACIÓN:',
            error.message
        );

        try {
            await closeDatabaseConnections();

        } catch (closeError) {

            console.error(
                'Error cerrando conexiones después del fallo:',
                closeError.message
            );
        }

        process.exitCode = 1;
    }
}

startServer();
