const express = require('express');

const router = express.Router();

function consultar(tx, sql, params = []) {
    return new Promise((resolve, reject) => {
        tx.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row);
        });
    });
}

function ejecutar(tx, sql, params = []) {
    return new Promise((resolve, reject) => {
        tx.run(sql, params, function (err) {
            if (err) return reject(err);
            resolve({
                lastID: this.lastID,
                changes: this.changes
            });
        });
    });
}


// ===============================
// 🟢 APERTURA
// ===============================
router.post('/apertura', async (req, res) => {

    const db = req.app.locals.db;

    if (!req.body || typeof req.body.monto === "undefined") {
        return res.status(400).json({
            error: "Monto requerido"
        });
    }

    const monto = Number(req.body.monto);

    if (isNaN(monto) || monto <= 0) {
        return res.status(400).json({
            error: 'Monto inválido'
        });
    }

    try {

        const resultado = await db.withTransaction(async tx => {

            const row = await consultar(tx, `
                SELECT
                    (
                        SELECT COUNT(*)
                        FROM caja
                        WHERE tipo='apertura'
                        AND date(fecha)=date('now', 'localtime')
                    ) as aperturas,
                    (
                        SELECT COUNT(*)
                        FROM caja
                        WHERE tipo='cierre'
                        AND date(fecha)=date('now', 'localtime')
                    ) as cierres
            `);

            if (row.aperturas > row.cierres) {
                return { error: 'Caja ya abierta', status: 400 };
            }

            await ejecutar(tx, `
                INSERT INTO caja (
                    tipo,
                    monto,
                    descripcion,
                    fecha
                )
                VALUES (
                    'apertura',
                    ?,
                    'Apertura de caja',
                    datetime('now', 'localtime')
                )
            `, [monto]);

            return { ok: true };
        });

        if (resultado.error) {
            return res.status(resultado.status).json({
                error: resultado.error
            });
        }

        res.json({ ok: true });

    } catch (err) {

        res.status(500).json({
            error: err.message
        });
    }
});


// ===============================
// 🔴 CIERRE
// ===============================
router.post('/cierre', async (req, res) => {

    const db = req.app.locals.db;

    if (!req.body || typeof req.body.monto === "undefined") {
        return res.status(400).json({
            error: "Monto requerido"
        });
    }

    const monto = Number(req.body.monto);

    if (isNaN(monto) || monto <= 0) {
        return res.status(400).json({
            error: 'Monto inválido'
        });
    }

    try {

        const resultado = await db.withTransaction(async tx => {

            const row = await consultar(tx, `
                SELECT tipo
                FROM caja
                WHERE date(fecha)=date('now', 'localtime')
                ORDER BY id DESC
                LIMIT 1
            `);

            if (!row) {
                return {
                    error: 'No hay caja abierta',
                    status: 400
                };
            }

            if (row.tipo === 'cierre') {
                return {
                    error: 'La caja ya está cerrada',
                    status: 400
                };
            }

            await ejecutar(tx, `
                INSERT INTO caja (
                    tipo,
                    monto,
                    descripcion,
                    fecha
                )
                VALUES (
                    'cierre',
                    ?,
                    'Cierre de caja',
                    datetime('now', 'localtime')
                )
            `, [monto]);

            return { ok: true };
        });

        if (resultado.error) {
            return res.status(resultado.status).json({
                error: resultado.error
            });
        }

        res.json({ ok: true });

    } catch (err) {

        res.status(500).json({
            error: err.message
        });
    }
});


// ===============================
// 💸 EGRESO
// ===============================
router.post('/egreso', async (req, res) => {

    const db = req.app.locals.db;

    if (!req.body) {
        return res.status(400).json({
            error: 'Datos requeridos'
        });
    }

    const monto = Number(req.body.monto);

    const descripcion =
        String(req.body.descripcion || '').trim();

    if (isNaN(monto) || monto <= 0) {
        return res.status(400).json({
            error: 'Monto inválido'
        });
    }

    if (!descripcion) {
        return res.status(400).json({
            error: 'Descripción obligatoria'
        });
    }

    try {

        const resultado = await db.withTransaction(async tx => {

            const row = await consultar(tx, `
                SELECT
                    (
                        SELECT COUNT(*)
                        FROM caja
                        WHERE tipo='apertura'
                        AND date(fecha)=date('now', 'localtime')
                    ) as aperturas,
                    (
                        SELECT COUNT(*)
                        FROM caja
                        WHERE tipo='cierre'
                        AND date(fecha)=date('now', 'localtime')
                    ) as cierres
            `);

            if (row.aperturas <= row.cierres) {
                return {
                    error: 'La caja está cerrada',
                    status: 400
                };
            }

            await ejecutar(tx, `
                INSERT INTO caja (
                    tipo,
                    monto,
                    descripcion,
                    fecha
                )
                VALUES (
                    'egreso',
                    ?,
                    ?,
                    datetime('now', 'localtime')
                )
            `, [monto, descripcion]);

            return { ok: true };
        });

        if (resultado.error) {
            return res.status(resultado.status).json({
                error: resultado.error
            });
        }

        res.json({ ok: true });

    } catch (err) {

        res.status(500).json({
            error: err.message
        });
    }
});


// ===============================
// 📊 RESUMEN
// ===============================
router.get('/resumen', (req, res) => {

    const db = req.app.locals.db;

    db.all(`
        SELECT tipo, SUM(monto) as total
        FROM caja
        GROUP BY tipo
    `, [], (err, rows) => {

        if (err) {

            return res.status(500).json({
                error: err.message
            });
        }

        const data = {

            apertura: 0,
            ingreso: 0,
            egreso: 0,
            cierre: 0
        };

        rows.forEach(r => {

            data[r.tipo] = r.total || 0;
        });

        data.esperado =
            data.apertura +
            data.ingreso -
            data.egreso;

        data.diferencia =
            data.cierre -
            data.esperado;

        res.json(data);
    });
});


// ===============================
// 🟡 ESTADO
// ===============================
router.get('/estado', (req, res) => {

    const db = req.app.locals.db;

    db.get(`
        SELECT

          (
            SELECT COUNT(*)
            FROM caja
            WHERE tipo='apertura'
            AND date(fecha)=date('now', 'localtime')
          ) as aperturas,

          (
            SELECT COUNT(*)
            FROM caja
            WHERE tipo='cierre'
            AND date(fecha)=date('now', 'localtime')
          ) as cierres
    `, [], (err, row) => {

        if (err) {

            return res.status(500).json({
                error: err.message
            });
        }

        res.json({

            estado:
                row.aperturas > row.cierres
                    ? 'ABIERTA'
                    : 'CERRADA'
        });
    });
});


// ===============================
// 📚 HISTORIAL
// ===============================
router.get('/historial', (req, res) => {

    const db = req.app.locals.db;

    const query = `
        SELECT

            DATE(fecha) as fecha,

            SUM(
                CASE
                    WHEN tipo='apertura'
                    THEN monto
                    ELSE 0
                END
            ) as apertura,

            SUM(
                CASE
                    WHEN tipo='ingreso'
                    THEN monto
                    ELSE 0
                END
            ) as ingresos,

            SUM(
                CASE
                    WHEN tipo='egreso'
                    THEN monto
                    ELSE 0
                END
            ) as egresos,

            SUM(
                CASE
                    WHEN tipo='cierre'
                    THEN monto
                    ELSE 0
                END
            ) as cierre

        FROM caja

        GROUP BY DATE(fecha)

        ORDER BY fecha DESC
    `;

    db.all(query, [], (err, rows) => {

        if (err) {

            console.error(err);

            return res.status(500).json({
                error: 'Error historial'
            });
        }

        res.json(rows || []);
    });
});


// ===============================
// 📋 REPORTE DIARIO
// ===============================
router.get('/reporte-diario', (req, res) => {

    const db = req.app.locals.db;

    const query = `
        SELECT

            DATE(fecha) as fecha,

            SUM(
                CASE
                    WHEN tipo='apertura'
                    THEN monto
                    ELSE 0
                END
            ) as apertura,

            SUM(
                CASE
                    WHEN tipo='ingreso'
                    THEN monto
                    ELSE 0
                END
            ) as ingresos,

            SUM(
                CASE
                    WHEN tipo='egreso'
                    THEN monto
                    ELSE 0
                END
            ) as egresos,

            SUM(
                CASE
                    WHEN tipo='cierre'
                    THEN monto
                    ELSE 0
                END
            ) as cierre

        FROM caja

        WHERE DATE(fecha)=
        date('now', 'localtime')

        GROUP BY DATE(fecha)
    `;

    db.get(query, [], (err, row) => {

        if (err) {

            console.error(
                'Error reporte diario:',
                err
            );

            return res.status(500).json({
                error: 'Error al generar reporte'
            });
        }

        const apertura =
            row?.apertura ?? 0;

        const ingresos =
            row?.ingresos ?? 0;

        const egresos =
            row?.egresos ?? 0;

        const cierreReal =
            row?.cierre ?? 0;

        const esperado =
            apertura +
            ingresos -
            egresos;

        const diferencia =
            cierreReal -
            esperado;

        res.json({

            fecha:
                row?.fecha
                ||
                new Date()
                    .toISOString()
                    .slice(0, 10),

            apertura,

            ingresos,

            esperado,

            egresos,

            real:
                cierreReal,

            diferencia
        });
    });
});

module.exports = router;