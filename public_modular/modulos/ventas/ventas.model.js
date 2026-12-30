
// modulos/ventas/ventas.model.js

/**
 * =====================================
 * UTILIDADES SQL TRANSACCIONALES
 * =====================================
 */

function ejecutar(tx, sql, params = []) {

    return new Promise((resolve, reject) => {

        tx.run(sql, params, function (err) {

            if (err) {
                return reject(err);
            }

            resolve({
                lastID: this.lastID,
                changes: this.changes
            });
        });
    });
}

function consultar(tx, sql, params = []) {

    return new Promise((resolve, reject) => {

        tx.get(sql, params, (err, row) => {

            if (err) {
                return reject(err);
            }

            resolve(row);
        });
    });
}

/**
 * =====================================
 * VALIDAR STOCK DISPONIBLE
 * =====================================
 */

async function validarStock(tx, detalle) {

    if (!detalle || detalle.length === 0) {
        throw new Error('No hay productos');
    }

    for (const item of detalle) {

        const sql = `
            SELECT
                id,
                nombre,
                stock
            FROM productos
            WHERE id = ?
        `;

        const producto = await consultar(
            tx,
            sql,
            [item.producto_id]
        );

        if (!producto) {
            throw new Error(
                `Producto inexistente ID ${item.producto_id}`
            );
        }

        if (producto.stock < item.cantidad) {
            throw new Error(
                `Stock insuficiente para ${producto.nombre}`
            );
        }
    }

    return true;
}

/**
 * =====================================
 * DESCONTAR STOCK REAL
 * =====================================
 */

async function descontarStock(tx, detalle) {

    for (const item of detalle) {

        const sql = `
            UPDATE productos
            SET stock = stock - ?
            WHERE id = ?
            AND stock >= ?
        `;

        const resultado = await ejecutar(
            tx,
            sql,
            [
                item.cantidad,
                item.producto_id,
                item.cantidad
            ]
        );

        if (resultado.changes === 0) {
            throw new Error('Stock insuficiente');
        }
    }

    return true;
}

/**
 * =====================================
 * REGISTRAR MOVIMIENTO STOCK
 * =====================================
 */

async function registrarMovimientoStock(
    tx,
    detalle,
    ventaId = null
) {

    if (!detalle || detalle.length === 0) {
        return true;
    }

    for (const item of detalle) {

        const producto = await consultar(
            tx,
            `
                SELECT stock
                FROM productos
                WHERE id = ?
            `,
            [item.producto_id]
        );

        if (!producto) {
            throw new Error('Producto no encontrado');
        }

        const stockNuevo = Number(producto.stock);

        const stockAnterior =
            stockNuevo + Number(item.cantidad);

        const sqlMovimiento = `
            INSERT INTO stock_movimientos
            (
                producto_id,
                tipo,
                cantidad,
                motivo,
                referencia_id,
                usuario,
                stock_anterior,
                stock_nuevo,
                observacion,
                fecha
            )
            VALUES
            (
                ?,
                'venta',
                ?,
                ?,
                ?,
                ?,
                ?,
                ?,
                ?,
                datetime('now', 'localtime')
            )
        `;

        await ejecutar(
            tx,
            sqlMovimiento,
            [
                item.producto_id,
                item.cantidad,
                'Venta automática',
                ventaId,
                'sistema',
                stockAnterior,
                stockNuevo,
                `Venta #${ventaId}`
            ]
        );
    }

    return true;
}

/**
 * =====================================
 * INSERTAR VENTA
 * =====================================
 */

async function insertarVenta(tx, venta) {

    const sql = `
        INSERT INTO ventas
        (
            cliente,
            total,
            fecha
        )
        VALUES
        (
            ?,
            ?,
            datetime('now', 'localtime')
        )
    `;

    const resultado = await ejecutar(
        tx,
        sql,
        ["", venta.total]
    );

    return resultado.lastID;
}

/**
 * =====================================
 * INSERTAR DETALLE
 * =====================================
 */

async function insertarDetalle(tx, detalle, ventaId) {

    const sql = `
        INSERT INTO ventas_detalle
        (
            venta_id,
            producto,
            cantidad,
            precio_unitario,
            subtotal
        )
        VALUES
        (
            ?, ?, ?, ?, ?
        )
    `;

    for (const item of detalle) {

        const subtotal =
            item.precio * item.cantidad;

        await ejecutar(
            tx,
            sql,
            [
                ventaId,
                item.producto_id,
                item.cantidad,
                item.precio,
                subtotal
            ]
        );
    }

    return true;
}

module.exports = {
    validarStock,
    descontarStock,
    registrarMovimientoStock,
    insertarVenta,
    insertarDetalle
};
