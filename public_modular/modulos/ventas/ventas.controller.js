
const db = require('../../db');

const {
    validarStock,
    descontarStock,
    registrarMovimientoStock,
    insertarVenta,
    insertarDetalle
} = require('./ventas.model');

/**
 * =====================================
 * VERIFICAR CAJA ABIERTA
 * =====================================
 */
function verificarCajaAbierta(tx) {

    return new Promise((resolve, reject) => {

        tx.get(
            `SELECT * FROM caja ORDER BY id DESC LIMIT 1`,
            [],
            (error, row) => {

                if (error) return reject(error);

                resolve(row && row.tipo !== 'cierre');
            }
        );

    });

}

/**
 * =====================================
 * REGISTRAR INGRESO EN CAJA
 * =====================================
 */
function registrarIngresoCaja(tx, monto, ventaId) {

    return new Promise((resolve, reject) => {

        tx.run(
            `INSERT INTO caja (tipo, monto, descripcion)
             VALUES (?, ?, ?)`,
            [
                'ingreso',
                monto,
                `Venta automática #${ventaId}`
            ],
            function (error) {

                if (error) return reject(error);

                resolve({
                    lastID: this.lastID,
                    changes: this.changes
                });

            }
        );

    });

}

/**
 * =====================================
 * CREAR VENTA
 * =====================================
 */
async function crearVenta(data) {

    return db.withTransaction(async tx => {

        // 1. Verificar que la caja esté abierta.
        const cajaAbierta = await verificarCajaAbierta(tx);

        if (!cajaAbierta) {
            throw new Error('No hay caja abierta');
        }

        // 2. Validar stock disponible.
        await validarStock(tx, data.detalle);

        // 3. Registrar la venta.
        const ventaId = await insertarVenta(tx, data);

        // 4. Registrar los detalles.
        await insertarDetalle(tx, data.detalle, ventaId);

        // 5. Descontar stock.
        await descontarStock(tx, data.detalle);

        // 6. Registrar movimientos de inventario.
        await registrarMovimientoStock(tx, data.detalle, ventaId);

        // 7. Registrar el ingreso en Caja.
        await registrarIngresoCaja(tx, data.total, ventaId);

        return {
            ok: true,
            msg: 'Venta guardada correctamente',
            ventaId
        };

    });

}

module.exports = {
    crearVenta
};
