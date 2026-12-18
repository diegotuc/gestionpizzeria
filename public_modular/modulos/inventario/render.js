// =====================================
// HELPERS DOM SEGUROS
// =====================================

function crearCelda(valor) {
    const td = document.createElement('td');
    td.textContent =
        valor === null || valor === undefined
            ? ''
            : String(valor);

    return td;
}

function crearBoton(texto, accion, id, nombre, precio) {
    const button = document.createElement('button');

    button.type = 'button';
    button.textContent = texto;

    button.addEventListener('click', () => {
        const ui = window.inventarioUI;

        if (!ui) return;

        switch (accion) {
            case 'editar':
                ui.editar(id, nombre, precio);
                break;

            case 'desactivar':
                ui.desactivar(id);
                break;

            case 'reactivar':
                ui.reactivar(id);
                break;

            case 'ingresar':
                ui.ingresarStock(id, nombre);
                break;
        }
    });

    return button;
}

function crearCeldaAcciones(producto) {
    const td = document.createElement('td');

    td.appendChild(
        crearBoton(
            'Editar',
            'editar',
            producto.id,
            producto.nombre,
            producto.precio
        )
    );

    if (Number(producto.activo) === 1) {
        td.appendChild(
            crearBoton(
                'Desactivar',
                'desactivar',
                producto.id
            )
        );
    } else {
        td.appendChild(
            crearBoton(
                'Reactivar',
                'reactivar',
                producto.id
            )
        );
    }

    return td;
}

// =====================================
// RENDER PRODUCTOS
// =====================================

export function renderProductos(productos = []) {
    const tbody = document.getElementById(
        'tabla-productos'
    );

    if (!tbody) return;

    tbody.replaceChildren();

    productos.forEach(prod => {
        const tr = document.createElement('tr');

        const stock = Number(prod.stock);

        let estadoStock = '';
        let claseStock = '';

        if (stock <= 5) {
            estadoStock = '🔴 CRÍTICO';
            claseStock = 'stock-critico';

        } else if (stock < 10) {
            estadoStock = '🟠 BAJO';
            claseStock = 'stock-bajo';

        } else {
            estadoStock = '🟢 ALTO';
            claseStock = 'stock-alto';
        }

        tr.classList.add(claseStock);

        const activoTexto =
            Number(prod.activo) === 1
                ? 'Sí'
                : 'No';

        // ID
        tr.appendChild(
            crearCelda(prod.id)
        );

        // Nombre
        tr.appendChild(
            crearCelda(prod.nombre)
        );

        // Precio
        tr.appendChild(
            crearCelda(`$${prod.precio}`)
        );

        // Stock
        const tdStock = document.createElement('td');

        tdStock.appendChild(
            document.createTextNode(String(stock))
        );

        const badge = document.createElement('div');

        badge.classList.add('badge-stock');
        badge.textContent = estadoStock;

        tdStock.appendChild(badge);
        tr.appendChild(tdStock);

        // Estado
        tr.appendChild(
            crearCelda(activoTexto)
        );

        // Acciones
        tr.appendChild(
            crearCeldaAcciones(prod)
        );

        // Ingreso de stock
        const tdIngreso = document.createElement('td');

        tdIngreso.appendChild(
            crearBoton(
                'Ingresar',
                'ingresar',
                prod.id,
                prod.nombre
            )
        );

        tr.appendChild(tdIngreso);

        tbody.appendChild(tr);
    });
}

// =====================================
// RENDER AUDITORÍA
// =====================================

export function renderAuditoria(datos = []) {
    const tbody = document.getElementById(
        'tabla-auditoria'
    );

    if (!tbody) return;

    tbody.replaceChildren();

    datos.forEach(item => {
        const tr = document.createElement('tr');

        tr.appendChild(
            crearCelda(item.id)
        );

        tr.appendChild(
            crearCelda(item.producto_nombre || '-')
        );

        tr.appendChild(
            crearCelda(item.accion)
        );

        // Valor anterior
        const tdAnterior = document.createElement('td');
        const preAnterior = document.createElement('pre');

        preAnterior.textContent =
            item.valor_anterior || '-';

        tdAnterior.appendChild(preAnterior);
        tr.appendChild(tdAnterior);

        // Valor nuevo
        const tdNuevo = document.createElement('td');
        const preNuevo = document.createElement('pre');

        preNuevo.textContent =
            item.valor_nuevo || '-';

        tdNuevo.appendChild(preNuevo);
        tr.appendChild(tdNuevo);

        tr.appendChild(
            crearCelda(item.fecha)
        );

        tbody.appendChild(tr);
    });
}

// =====================================
// RENDER MÉTRICAS
// =====================================

export function renderMetricas(metricas = {}) {
    const container = document.getElementById(
        'metricas-inventario'
    );

    if (!container) return;

    container.replaceChildren();

    const obtenerNumero = valor =>
        Number.isFinite(valor) ? valor : 0;

    const tarjetas = [
        {
            titulo: '✅ Activos',
            valor: obtenerNumero(metricas.productosActivos),
            clase: 'card-metrica'
        },
        {
            titulo: '⛔ Inactivos',
            valor: obtenerNumero(metricas.productosInactivos),
            clase: 'card-metrica'
        },
        {
            titulo: '🔴 Críticos',
            valor: obtenerNumero(metricas.productosCriticos),
            clase: 'card-metrica alerta'
        },
        {
            titulo: '📦 Sin Stock',
            valor: obtenerNumero(metricas.productosSinStock),
            clase: 'card-metrica alerta'
        },
        {
            titulo: '💰 Inventario',
            valor: `$${obtenerNumero(metricas.valorTotalInventario)}`,
            clase: 'card-metrica total'
        }
    ];

    tarjetas.forEach(item => {
        const tarjeta = document.createElement('div');
        tarjeta.className = item.clase;

        const titulo = document.createElement('h3');
        titulo.textContent = item.titulo;

        const valor = document.createElement('p');
        valor.textContent = String(item.valor);

        tarjeta.appendChild(titulo);
        tarjeta.appendChild(valor);

        container.appendChild(tarjeta);
    });
}