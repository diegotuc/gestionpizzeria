
const express = require('express');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const router = express.Router();



// =====================================
// CONEXIONES SQLITE
// =====================================

// Se conserva la conexión compartida para las lecturas.
const db = require('../../db');



// =====================================
// CONEXIÓN TRANSACCIONAL SQLITE
// =====================================

// Ambas conexiones utilizan la misma base de datos.
const dbPath = process.env.PIZZERIA_DB_PATH
    ? path.resolve(process.env.PIZZERIA_DB_PATH)
    : path.resolve(__dirname, '..', '..', '..', 'pizzeria_modular.db');

// Evitar que SQLite cree accidentalmente una base vacía.
if (!fs.existsSync(dbPath)) {
    throw new Error(
        `La base de datos de Inventario no existe: ${dbPath}`
    );
}

if (!fs.statSync(dbPath).isFile()) {
    throw new Error(
        `La ruta de Inventario no corresponde a un archivo: ${dbPath}`
    );
}

// =====================================
// DISPONIBILIDAD SQLITE
// =====================================

let resolveTxDbReady;
let rejectTxDbReady;

const txDbReady = new Promise((resolve, reject) => {
    resolveTxDbReady = resolve;
    rejectTxDbReady = reject;
});

txDbReady.catch(() => {});

let txDbOpened = false;
let txDbUsable = true;
let txDbFailure = null;

// Conexión exclusiva para transacciones de Inventario.
const txDb = new sqlite3.Database(dbPath, error => {
    if (error) {
        rejectTxDbReady(error);
        return;
    }

    txDbOpened = true;
    resolveTxDbReady();
});

txDb.configure('busyTimeout', 5000);

// =====================================
// HELPERS SQLITE
// =====================================

function run(database, sql, params = []) {
    return new Promise((resolve, reject) => {
        database.run(sql, params, function (err) {
            if (err) {
                reject(err);
                return;
            }

            resolve({
                lastID: this.lastID,
                changes: this.changes
            });
        });
    });
}

function get(database, sql, params = []) {
    return new Promise((resolve, reject) => {
        database.get(sql, params, (err, row) => {
            if (err) {
                reject(err);
                return;
            }

            resolve(row);
        });
    });
}

function all(database, sql, params = []) {
    return new Promise((resolve, reject) => {
        database.all(sql, params, (err, rows) => {
            if (err) {
                reject(err);
                return;
            }

            resolve(rows);
        });
    });
}

// =====================================
// COLA DE TRANSACCIONES
// =====================================

let transactionQueue = Promise.resolve();
let closing = false;
let databaseClosePromise = null;

function withTransaction(callback) {

    if (closing) {
        return Promise.reject(
            new Error('La conexión de Inventario está cerrándose')
        );
    }

    const operation = transactionQueue.then(async () => {

        await txDbReady;

        if (!txDbUsable) {
            throw txDbFailure || new Error(
                'La conexión transaccional de Inventario no está disponible'
            );
        }

        await run(txDb, 'BEGIN IMMEDIATE');

        try {
            const result = await callback(txDb);

            await run(txDb, 'COMMIT');

            return result;

        } catch (error) {

            try {
                await run(txDb, 'ROLLBACK');

            } catch (rollbackError) {

                txDbUsable = false;

                txDbFailure = new Error(
                    'La conexión de Inventario quedó inutilizable porque falló ROLLBACK'
                );

                txDbFailure.cause = rollbackError;

                console.error(
                    'Error ejecutando ROLLBACK. Se bloquean nuevas transacciones:',
                    rollbackError
                );
            }

            throw error;
        }
    });

    transactionQueue = operation.catch(() => {});

    return operation;
}

// =====================================
// DISPONIBILIDAD Y CIERRE SQLITE
// =====================================

router.ready = function () {
    return txDbReady;
};

router.closeDatabase = function () {

    if (databaseClosePromise) {
        return databaseClosePromise;
    }

    closing = true;

    databaseClosePromise = (async () => {

        try {
            await txDbReady;

        } catch (error) {
            console.error(
                'Error esperando la conexión de Inventario:',
                error.message
            );
        }

        await transactionQueue;

        if (!txDbOpened) {
            console.log(
                'Conexión de Inventario no abierta; no requiere cierre'
            );
            return;
        }

        await new Promise((resolve, reject) => {

            txDb.close(error => {

                if (error) {
                    reject(error);
                    return;
                }

                txDbOpened = false;

                console.log(
                    'Conexión SQLite de Inventario cerrada'
                );

                resolve();
            });
        });
    })();

    return databaseClosePromise;
};


// =====================================
// VALIDACIONES
// =====================================

function isValidId(value) {
    return (
        typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value > 0
    );
}

function parseRouteId(value) {
    if (!/^[1-9]\d*$/.test(value)) {
        return null;
    }

    const id = Number(value);

    return Number.isSafeInteger(id) ? id : null;
}

function isValidNumber(value, minimum = 0) {
    return (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= minimum
    );
}

function isValidName(value) {
    return (
        typeof value === 'string' &&
        value.trim().length > 0
    );
}

function errorResponse(res, error, message) {
    console.error(message, error);

    return res.status(500).json({
        ok: false,
        error: message
    });
}

// =====================================
// TEST
// =====================================

router.get('/test', (req, res) => {
    res.json({
        ok: true,
        modulo: 'inventario funcionando'
    });
});

// =====================================
// PRODUCTOS ACTIVOS
// =====================================

router.get('/productos', (req, res) => {
    const sql = `
        SELECT id, nombre, precio, stock
        FROM productos
        WHERE activo = 1
        ORDER BY id DESC
    `;

    db.all(sql, [], (err, rows) => {
        if (err) {
            return errorResponse(
                res,
                err,
                'Error obteniendo productos'
            );
        }

        res.json(rows);
    });
});

// =====================================
// CREAR PRODUCTO
// =====================================

router.post('/productos', async (req, res) => {
    const { nombre, precio, stock } = req.body || {};

    if (!isValidName(nombre)) {
        return res.status(400).json({
            ok: false,
            error: 'Nombre requerido'
        });
    }

    if (!isValidNumber(precio)) {
        return res.status(400).json({
            ok: false,
            error: 'Precio inválido'
        });
    }

    if (!isValidNumber(stock)) {
        return res.status(400).json({
            ok: false,
            error: 'Stock inválido'
        });
    }

    try {
        const result = await withTransaction(database =>
            run(
                database,
                `
                    INSERT INTO productos
                    (nombre, precio, stock, activo)
                    VALUES (?, ?, ?, 1)
                `,
                [nombre.trim(), precio, stock]
            )
        );

        res.json({
            ok: true,
            id: result.lastID,
            msg: 'Producto creado correctamente'
        });

    } catch (error) {
        errorResponse(
            res,
            error,
            'Error creando producto'
        );
    }
});

// =====================================
// PRODUCTOS ADMIN
// =====================================

router.get('/productos-admin', (req, res) => {
    const sql = `
        SELECT id, nombre, precio, stock, activo
        FROM productos
        ORDER BY nombre ASC
    `;

    db.all(sql, [], (err, rows) => {
        if (err) {
            return errorResponse(
                res,
                err,
                'Error obteniendo productos'
            );
        }

        res.json(rows);
    });
});

// =====================================
// INGRESAR STOCK
// =====================================

router.post('/ingresar-stock', async (req, res) => {
    const {
        producto_id,
        cantidad,
        motivo
    } = req.body || {};

    if (!isValidId(producto_id)) {
        return res.status(400).json({
            ok: false,
            error: 'producto_id inválido'
        });
    }

    if (!isValidNumber(cantidad) || cantidad <= 0) {
        return res.status(400).json({
            ok: false,
            error: 'cantidad inválida'
        });
    }

    const motivoFinal =
        typeof motivo === 'string' && motivo.trim()
            ? motivo.trim()
            : 'Ingreso manual';

    try {
        await withTransaction(async database => {
            const producto = await get(
                database,
                `
                    SELECT stock, activo
                    FROM productos
                    WHERE id = ?
                `,
                [producto_id]
            );

            if (!producto) {
                const error = new Error(
                    'Producto no encontrado'
                );
                error.status = 404;
                throw error;
            }

            if (Number(producto.activo) !== 1) {
            const error = new Error(
                'El producto ya está desactivado'
    );
    error.status = 409;
    throw error;
}

            const stockAnterior = Number(producto.stock);

            if (!Number.isFinite(stockAnterior) || stockAnterior < 0) {
                throw new Error(
                    'El stock actual del producto es inválido'
                );
            }

            const stockNuevo = stockAnterior + cantidad;

            if (!Number.isFinite(stockNuevo)) {
                throw new Error(
                    'El stock resultante es inválido'
                );
            }

            await run(
                database,
                `
                    UPDATE productos
                    SET stock = ?
                    WHERE id = ?
                `,
                [stockNuevo, producto_id]
            );

            await run(
                database,
                `
                    INSERT INTO auditoria_productos
                    (
                        producto_id,
                        accion,
                        valor_anterior,
                        valor_nuevo,
                        fecha
                    )
                    VALUES (
                        ?,
                        ?,
                        ?,
                        ?,
                        datetime('now', 'localtime')
                    )
                `,
                [
                    producto_id,
                    'ingreso_stock',
                    JSON.stringify({
                        stock: stockAnterior
                    }),
                    JSON.stringify({
                        stock: stockNuevo,
                        cantidad_ingresada: cantidad,
                        motivo: motivoFinal
                    })
                ]
            );

            await run(
                database,
                `
                    INSERT INTO stock_movimientos
                    (
                        producto_id,
                        tipo,
                        cantidad,
                        motivo,
                        fecha
                    )
                    VALUES (
                        ?,
                        'ingreso',
                        ?,
                        ?,
                        datetime('now', 'localtime')
                    )
                `,
                [producto_id, cantidad, motivoFinal]
            );
        });

        res.json({
            ok: true,
            msg: 'Stock actualizado correctamente'
        });

    } catch (error) {
        if (error.status === 404 || error.status === 409) {
            return res.status(error.status).json({
                ok: false,
                error: error.message
            });
        }

        errorResponse(
            res,
            error,
            'Error registrando ingreso de stock'
        );
    }
});

// =====================================
// DESACTIVAR PRODUCTO
// =====================================

router.put(
    '/productos/:id/desactivar',
    async (req, res) => {
        const id = parseRouteId(req.params.id);

        if (!id) {
            return res.status(400).json({
                ok: false,
                error: 'ID de producto inválido'
            });
        }

        try {
            await withTransaction(async database => {
                const producto = await get(
                    database,
                    `
                        SELECT activo
                        FROM productos
                        WHERE id = ?
                    `,
                    [id]
                );

                if (!producto) {
                    const error = new Error(
                        'Producto no encontrado'
                    );
                    error.status = 404;
                    throw error;
                }

                if (Number(producto.activo) !== 1) {
                    const error = new Error(
                        'El producto ya está desactivado'
                    );
                    error.status = 409;
                    throw error;
                }
                await run(
                    database,
                    `
                        UPDATE productos
                        SET activo = 0
                        WHERE id = ?
                    `,
                    [id]
                );

                await run(
                    database,
                    `
                        INSERT INTO auditoria_productos
                        (
                            producto_id,
                            accion,
                            valor_anterior,
                            valor_nuevo,
                            fecha
                        )
                        VALUES (
                            ?,
                            ?,
                            ?,
                            ?,
                            datetime('now', 'localtime')
                        )
                    `,
                    [
                        id,
                        'desactivar_producto',
                        JSON.stringify({ estado: 'activo' }),
                        JSON.stringify({ estado: 'desactivado' })
                    ]
                );
            });

            res.json({
                ok: true,
                msg: 'Producto desactivado'
            });

        } catch (error) {
            if (error.status) {
                return res.status(error.status).json({
                    ok: false,
                    error: error.message
                });
            }

            errorResponse(
                res,
                error,
                'Error desactivando producto'
            );
        }
    }
);

// =====================================
// REACTIVAR PRODUCTO
// =====================================

router.put(
    '/productos/:id/reactivar',
    async (req, res) => {
        const id = parseRouteId(req.params.id);

        if (!id) {
            return res.status(400).json({
                ok: false,
                error: 'ID de producto inválido'
            });
        }

        try {
            await withTransaction(async database => {
                const producto = await get(
                    database,
                    `
                        SELECT activo
                        FROM productos
                        WHERE id = ?
                    `,
                    [id]
                );

                if (!producto) {
                    const error = new Error(
                        'Producto no encontrado'
                    );
                    error.status = 404;
                    throw error;
                }

                if (Number(producto.activo) !== 0) {
                    const error = new Error(
                        'El producto ya está activo'
                    );
                    error.status = 409;
                    throw error;
                }

                await run(
                    database,
                    `
                        UPDATE productos
                        SET activo = 1
                        WHERE id = ?
                    `,
                    [id]
                );

                await run(
                    database,
                    `
                        INSERT INTO auditoria_productos
                        (
                            producto_id,
                            accion,
                            valor_anterior,
                            valor_nuevo,
                            fecha
                        )
                        VALUES (
                            ?,
                            ?,
                            ?,
                            ?,
                            datetime('now', 'localtime')
                        )
                    `,
                    [
                        id,
                        'reactivar_producto',
                        JSON.stringify({ estado: 'desactivado' }),
                        JSON.stringify({ estado: 'activo' })
                    ]
                );
            });

            res.json({
                ok: true,
                msg: 'Producto reactivado'
            });

        } catch (error) {
            if (error.status) {
                return res.status(error.status).json({
                    ok: false,
                    error: error.message
                });
            }

            errorResponse(
                res,
                error,
                'Error reactivando producto'
            );
        }
    }
);

// =====================================
// EDITAR PRODUCTO
// =====================================

router.put('/productos/:id', async (req, res) => {
    const id = parseRouteId(req.params.id);
    const { nombre, precio } = req.body || {};

    if (!id) {
        return res.status(400).json({
            ok: false,
            error: 'ID de producto inválido'
        });
    }

    if (!isValidName(nombre)) {
        return res.status(400).json({
            ok: false,
            error: 'Nombre requerido'
        });
    }

    if (!isValidNumber(precio)) {
        return res.status(400).json({
            ok: false,
            error: 'Precio inválido'
        });
    }

    try {
        await withTransaction(async database => {
            const producto = await get(
                database,
                `
                    SELECT nombre, precio
                    FROM productos
                    WHERE id = ?
                `,
                [id]
            );

            if (!producto) {
                const error = new Error(
                    'Producto no encontrado'
                );
                error.status = 404;
                throw error;
            }

            await run(
                database,
                `
                    UPDATE productos
                    SET nombre = ?, precio = ?
                    WHERE id = ?
                `,
                [nombre.trim(), precio, id]
            );

            await run(
                database,
                `
                    INSERT INTO auditoria_productos
                    (
                        producto_id,
                        accion,
                        valor_anterior,
                        valor_nuevo,
                        fecha
                    )
                    VALUES (
                        ?,
                        ?,
                        ?,
                        ?,
                        datetime('now', 'localtime')
                    )
                `,
                [
                    id,
                    'editar_producto',
                    JSON.stringify({
                        nombre: producto.nombre,
                        precio: producto.precio
                    }),
                    JSON.stringify({
                        nombre: nombre.trim(),
                        precio
                    })
                ]
            );
        });

        res.json({
            ok: true,
            msg: 'Producto actualizado'
        });

    } catch (error) {
        if (error.status === 404) {
            return res.status(404).json({
                ok: false,
                error: error.message
            });
        }

        errorResponse(
            res,
            error,
            'Error editando producto'
        );
    }
});

// =====================================
// HISTORIAL AUDITORÍA
// =====================================

router.get('/auditoria', (req, res) => {
    const sql = `
        SELECT
            a.id,
            a.producto_id,
            p.nombre AS producto_nombre,
            a.accion,
            a.valor_anterior,
            a.valor_nuevo,
            a.fecha
        FROM auditoria_productos a
        LEFT JOIN productos p
            ON p.id = a.producto_id
        ORDER BY a.fecha DESC
        LIMIT 50
    `;

    db.all(sql, [], (err, rows) => {
        if (err) {
            return errorResponse(
                res,
                err,
                'Error obteniendo auditoría'
            );
        }

        res.json(rows);
    });
});

// =====================================
// HISTORIAL MOVIMIENTOS STOCK
// =====================================

router.get('/movimientos', (req, res) => {
    const sql = `
        SELECT
            sm.id,
            sm.producto_id,
            p.nombre AS producto_nombre,
            sm.tipo,
            sm.cantidad,
            sm.motivo,
            sm.referencia_id,
            sm.usuario,
            sm.stock_anterior,
            sm.stock_nuevo,
            sm.observacion,
            sm.fecha
        FROM stock_movimientos sm
        LEFT JOIN productos p
            ON p.id = sm.producto_id
        ORDER BY sm.fecha DESC
        LIMIT 100
    `;

    db.all(sql, [], (err, rows) => {
        if (err) {
            return errorResponse(
                res,
                err,
                'Error obteniendo movimientos'
            );
        }

        res.json(rows);
    });
});

// =====================================
// MÉTRICAS INVENTARIO
// =====================================

router.get('/metricas', (req, res) => {
    const sql = `
        SELECT
            COUNT(
                CASE WHEN activo = 1 THEN 1 END
            ) AS productosActivos,

            COUNT(
                CASE WHEN activo = 0 THEN 1 END
            ) AS productosInactivos,

            COUNT(
                CASE WHEN stock <= 5 THEN 1 END
            ) AS productosCriticos,

            COUNT(
                CASE WHEN stock <= 0 THEN 1 END
            ) AS productosSinStock,

            ROUND(
                SUM(precio * stock),
                2
            ) AS valorTotalInventario

        FROM productos
    `;

    db.get(sql, [], (err, row) => {
        if (err) {
            return errorResponse(
                res,
                err,
                'Error obteniendo métricas'
            );
        }

        const metricas = row || {};

        res.json({
            productosActivos:
                Number.isFinite(metricas.productosActivos)
                    ? metricas.productosActivos : 0,

            productosInactivos:
                Number.isFinite(metricas.productosInactivos)
                    ? metricas.productosInactivos : 0,

            productosCriticos:
                Number.isFinite(metricas.productosCriticos)
                    ? metricas.productosCriticos : 0,

            productosSinStock:
                Number.isFinite(metricas.productosSinStock)
                    ? metricas.productosSinStock : 0,

            valorTotalInventario:
                Number.isFinite(metricas.valorTotalInventario)
                    ? metricas.valorTotalInventario : 0
       });
    });
});

module.exports = router;