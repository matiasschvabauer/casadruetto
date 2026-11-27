// ═══════════════════════════════════════════════════════════════════
// admin.js — Controlador del Panel de Administración
// ═══════════════════════════════════════════════════════════════════

import { db, useFirebase, localDb } from './firebase-config.js';
import {
    collection,
    getDocs,
    doc,
    setDoc,
    deleteDoc,
    addDoc,
    writeBatch
} from "https://www.gstatic.com/firebasejs/10.9.0/firebase-firestore.js";


// Configuración de Cloudinary (para subida de imágenes de productos)
// Reemplaza con los valores de tu propia cuenta/preset cuando los tengas creados.
const CLOUDINARY_URL = "https://api.cloudinary.com/v1_1/doissrwhj/image/upload";
const CLOUDINARY_PRESET = "druetto_preset";

let productsList = [];
let categoriesList = [];
let ordersList = [];


// ─── Inicialización Dinámica ───
window.addEventListener('authReady', async (e) => {
    const { isLoggedIn } = e.detail;
    
    // Si no está logueado y estamos en una página de admin (excepto login), handleAuthRedirect nos redirigirá
    if (!isLoggedIn && !window.location.pathname.includes('login.html')) {
        return;
    }

    // Inyectar datos del admin en la barra superior
    const adminEmailEl = document.getElementById('admin-email-display');
    if (adminEmailEl) {
        adminEmailEl.innerText = window.getCurrentUserEmail() || 'Administrador';
    }

    // Identificar qué panel estamos controlando
    if (document.getElementById('admin-stats-view')) {
        await initDashboard();
    } else if (document.getElementById('admin-products-table')) {
        await initProductsView();
    } else if (document.getElementById('admin-categories-table')) {
        await initCategoriesView();
    } else if (document.getElementById('admin-config-form')) {
        initConfigView();
    }
});


// ─── A. DASHBOARD VIEW ─────────────────────────────────────────────
async function initDashboard() {
    await loadAllData();

    // Métricas clave
    document.getElementById('stat-active-products').innerText = productsList.length;
    document.getElementById('stat-total-orders').innerText = ordersList.length;

    let totalRevenue = 0;
    ordersList.forEach(o => {
        if (o.status !== 'cancelled') totalRevenue += parseFloat(o.total) || 0;
    });

    document.getElementById('stat-revenue').innerText = `$${totalRevenue.toLocaleString('es-AR', { minimumFractionDigits: 2 })}`;

    const avgTicket = ordersList.length > 0 ? totalRevenue / ordersList.length : 0;
    document.getElementById('stat-avg-ticket').innerText = `$${avgTicket.toLocaleString('es-AR', { minimumFractionDigits: 2 })}`;

    // Órdenes recientes (Limitar a 5)
    const recContainer = document.getElementById('recent-orders-tbody');
    if (recContainer) {
        recContainer.innerHTML = '';
        const recent = [...ordersList].reverse().slice(0, 5);
        if (recent.length === 0) {
            recContainer.innerHTML = '<tr><td colspan="5" style="text-align:center;color:#888;">No hay órdenes recibidas aún.</td></tr>';
        } else {
            recent.forEach(o => {
                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td>#${o.id.substring(0, 6)}</td>
                    <td>${o.client}</td>
                    <td>$${parseFloat(o.total).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                    <td><span class="status-badge ${o.status || 'pending'}">${o.status || 'Pendiente'}</span></td>
                    <td>${o.date || 'Reciente'}</td>
                `;
                recContainer.appendChild(tr);
            });
        }
    }

    initDashboardCharts();
}

// ─── DASHBOARD CHARTS LOGIC ──────────────────────────────────────────
let revenueChartInstance = null;
let ordersChartInstance = null;
let currentChartDataSets = null;

function computeChartDataFromOrders(orders) {
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();

    const dayRev = [0, 0, 0, 0, 0, 0];
    const dayOrd = [0, 0, 0, 0, 0, 0];

    const weekRev = [0, 0, 0, 0, 0, 0, 0];
    const weekOrd = [0, 0, 0, 0, 0, 0, 0];

    const monthRev = [0, 0, 0, 0];
    const monthOrd = [0, 0, 0, 0];

    const yearRev = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const yearOrd = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

    const getMondayBasedDay = (dateObj) => {
        const d = dateObj.getDay();
        return d === 0 ? 6 : d - 1;
    };

    orders.forEach(o => {
        if (o.status === 'cancelled') return;
        const total = parseFloat(o.total) || 0;
        
        let oDate = null;
        if (o.createdAt) {
            oDate = new Date(o.createdAt);
        } else if (o.date) {
            const parts = o.date.split('/');
            if (parts.length === 3) {
                oDate = new Date(parts[2], parts[1] - 1, parts[0]);
            }
        }
        if (!oDate || isNaN(oDate.getTime())) {
            oDate = new Date();
        }

        if (oDate.getFullYear() === currentYear) {
            const m = oDate.getMonth();
            yearRev[m] += total;
            yearOrd[m] += 1;

            if (m === currentMonth) {
                const dayOfMonth = oDate.getDate();
                let weekIdx = Math.floor((dayOfMonth - 1) / 7);
                if (weekIdx > 3) weekIdx = 3;
                monthRev[weekIdx] += total;
                monthOrd[weekIdx] += 1;
            }

            const diffTime = now - oDate;
            const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
            if (diffDays >= 0 && diffDays < 7) {
                const dayIdx = getMondayBasedDay(oDate);
                weekRev[dayIdx] += total;
                weekOrd[dayIdx] += 1;
            }

            if (oDate.toDateString() === now.toDateString()) {
                const hour = oDate.getHours();
                const slot = Math.min(5, Math.floor(hour / 4));
                dayRev[slot] += total;
                dayOrd[slot] += 1;
            }
        }
    });

    return {
        revenue: {
            day: { labels: ['00:00', '04:00', '08:00', '12:00', '16:00', '20:00'], data: dayRev },
            week: { labels: ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'], data: weekRev },
            month: { labels: ['Semana 1', 'Semana 2', 'Semana 3', 'Semana 4'], data: monthRev },
            year: { labels: ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'], data: yearRev }
        },
        orders: {
            day: { labels: ['00:00', '04:00', '08:00', '12:00', '16:00', '20:00'], data: dayOrd },
            week: { labels: ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'], data: weekOrd },
            month: { labels: ['Semana 1', 'Semana 2', 'Semana 3', 'Semana 4'], data: monthOrd },
            year: { labels: ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'], data: yearOrd }
        }
    };
}

function initDashboardCharts() {
    if (typeof Chart === 'undefined') return;

    currentChartDataSets = computeChartDataFromOrders(ordersList);

    // 1. Gráfico de Facturación
    const revCtx = document.getElementById('revenueChart');
    if (revCtx) {
        if (revenueChartInstance) revenueChartInstance.destroy();
        
        const weekRev = currentChartDataSets.revenue.week;
        revenueChartInstance = new Chart(revCtx, {
            type: 'bar',
            data: {
                labels: weekRev.labels,
                datasets: [{
                    label: 'Facturación ($)',
                    data: weekRev.data,
                    backgroundColor: '#10b981',
                    hoverBackgroundColor: '#059669',
                    borderRadius: 6,
                    borderSkipped: false
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: function(context) {
                                return 'Facturación: $' + context.raw.toLocaleString('es-AR');
                            }
                        }
                    }
                },
                scales: {
                    x: { grid: { display: false }, ticks: { font: { family: 'Montserrat', size: 11 } } },
                    y: {
                        grid: { color: '#f3f4f6' },
                        beginAtZero: true,
                        ticks: {
                            font: { family: 'Montserrat', size: 10 },
                            callback: function(value) { return '$' + value.toLocaleString('es-AR'); }
                        }
                    }
                }
            }
        });
    }

    // 2. Gráfico de Órdenes Totales
    const ordCtx = document.getElementById('ordersChart');
    if (ordCtx) {
        if (ordersChartInstance) ordersChartInstance.destroy();

        const weekOrd = currentChartDataSets.orders.week;
        ordersChartInstance = new Chart(ordCtx, {
            type: 'bar',
            data: {
                labels: weekOrd.labels,
                datasets: [{
                    label: 'Órdenes Totales',
                    data: weekOrd.data,
                    backgroundColor: '#eab308',
                    hoverBackgroundColor: '#ca8a04',
                    borderRadius: 6,
                    borderSkipped: false
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: function(context) {
                                return 'Órdenes: ' + context.raw + ' pedidos';
                            }
                        }
                    }
                },
                scales: {
                    x: { grid: { display: false }, ticks: { font: { family: 'Montserrat', size: 11 } } },
                    y: {
                        grid: { color: '#f3f4f6' },
                        beginAtZero: true,
                        ticks: { font: { family: 'Montserrat', size: 10 }, precision: 0 }
                    }
                }
            }
        });
    }
}

window.updateRevenueChart = function(period, btn) {
    if (!revenueChartInstance || !currentChartDataSets || !currentChartDataSets.revenue[period]) return;
    
    if (btn) {
        const parent = btn.parentElement;
        if (parent) {
            parent.querySelectorAll('.chart-period-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
        }
    }

    const ds = currentChartDataSets.revenue[period];
    revenueChartInstance.data.labels = ds.labels;
    revenueChartInstance.data.datasets[0].data = ds.data;
    revenueChartInstance.update();
};

window.updateOrdersChart = function(period, btn) {
    if (!ordersChartInstance || !currentChartDataSets || !currentChartDataSets.orders[period]) return;

    if (btn) {
        const parent = btn.parentElement;
        if (parent) {
            parent.querySelectorAll('.chart-period-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
        }
    }

    const ds = currentChartDataSets.orders[period];
    ordersChartInstance.data.labels = ds.labels;
    ordersChartInstance.data.datasets[0].data = ds.data;
    ordersChartInstance.update();
};

// ─── B. PRODUCT MANAGEMENT VIEW ────────────────────────────────────
let activeSpecs = {};
let currentProductImages = [];
let localFilesToUpload = [];
let selectedProductIds = new Set();

// ─── SELECCIÓN Y EDICIÓN MASIVA DE PRODUCTOS ─────────────────────
window.toggleSelectAllProducts = function(checked) {
    const checkboxes = document.querySelectorAll('.product-select-checkbox');
    checkboxes.forEach(cb => {
        cb.checked = checked;
        if (checked) {
            selectedProductIds.add(cb.value);
        } else {
            selectedProductIds.delete(cb.value);
        }
    });
    updateBulkSelectionUI();
};

window.onProductCheckboxChange = function(checkbox) {
    if (checkbox.checked) {
        selectedProductIds.add(checkbox.value);
    } else {
        selectedProductIds.delete(checkbox.value);
    }
    const selectAllCb = document.getElementById('select-all-products');
    if (selectAllCb) {
        const total = document.querySelectorAll('.product-select-checkbox').length;
        selectAllCb.checked = total > 0 && selectedProductIds.size === total;
    }
    updateBulkSelectionUI();
};

window.clearBulkSelection = function() {
    selectedProductIds.clear();
    const selectAllCb = document.getElementById('select-all-products');
    if (selectAllCb) selectAllCb.checked = false;
    const checkboxes = document.querySelectorAll('.product-select-checkbox');
    checkboxes.forEach(cb => cb.checked = false);
    updateBulkSelectionUI();
};

function updateBulkSelectionUI() {
    const toolbar = document.getElementById('bulk-actions-toolbar');
    const countEl = document.getElementById('bulk-selected-count');
    const count = selectedProductIds.size;

    if (toolbar) {
        toolbar.style.display = count > 0 ? 'flex' : 'none';
    }
    if (countEl) {
        countEl.innerText = `${count} ${count === 1 ? 'seleccionado' : 'seleccionados'}`;
    }
}

// ─── ACCIONES MASIVAS POR SELECCIÓN ───────────────────────────────
window.openBulkStockPrompt = async function() {
    const ids = Array.from(selectedProductIds);
    if (ids.length === 0) return;

    const input = prompt(`Cambio Masivo de Stock para ${ids.length} productos:\n\n• Ingresa un número para establecer el stock directo (ej: 10).\n• O usa + o - para sumar/restar al stock actual (ej: +5 o -2):`);
    if (input === null || input.trim() === '') return;

    const str = input.trim();
    const isDelta = str.startsWith('+') || str.startsWith('-');
    const deltaVal = parseInt(str, 10) || 0;

    let updatedCount = 0;
    for (const id of ids) {
        const p = productsList.find(item => item.id === id);
        if (p) {
            if (isDelta) {
                p.stock = Math.max(0, (p.stock || 0) + deltaVal);
            } else {
                p.stock = Math.max(0, parseInt(str, 10) || 0);
            }
            p.updatedAt = new Date().toISOString();
            p.fechaModificacion = p.updatedAt;
            await saveSingleProductRecord(p);
            updatedCount++;
        }
    }

    alert(`Stock actualizado con éxito en ${updatedCount} productos.`);
    clearBulkSelection();
    await initProductsView();
};

window.openBulkWebPricePrompt = async function() {
    const ids = Array.from(selectedProductIds);
    if (ids.length === 0) return;

    const input = prompt(`Ajuste Masivo de Precio Web para ${ids.length} productos:\n\n• Ingresa un % de variación (ej: 15 para +15% o -10 para -10%).\n• O escribe un precio fijo antecedido por $ (ej: $5000):`);
    if (input === null || input.trim() === '') return;

    const str = input.trim();
    const isFixed = str.startsWith('$');
    const fixedVal = parseFloat(str.replace('$', '')) || 0;
    const pctVal = parseFloat(str) || 0;

    let updatedCount = 0;
    for (const id of ids) {
        const p = productsList.find(item => item.id === id);
        if (p) {
            if (isFixed) {
                p.price = Math.round(fixedVal);
            } else {
                p.price = Math.round(p.price * (1 + pctVal / 100));
            }
            if (p.priceMeLiPercent !== undefined && p.priceMeLiPercent !== null) {
                p.priceMeLi = Math.round(p.price * (1 + p.priceMeLiPercent / 100));
            }
            p.updatedAt = new Date().toISOString();
            p.fechaModificacion = p.updatedAt;
            await saveSingleProductRecord(p);
            updatedCount++;
        }
    }

    alert(`Precio Web actualizado con éxito en ${updatedCount} productos.`);
    clearBulkSelection();
    await initProductsView();
};

window.openBulkMeLiPricePrompt = async function() {
    const ids = Array.from(selectedProductIds);
    if (ids.length === 0) return;

    const input = prompt(`Ajuste Masivo de Precio Mercado Libre para ${ids.length} productos:\n\n• Ingresa el % de recargo que irá sobre el precio web (ej: 15 para +15% de recargo en MeLi, o 0 para mismo precio).\n• O antecede con $ para fijar un precio exacto en MeLi (ej: $65000):`);
    if (input === null || input.trim() === '') return;

    const str = input.trim();
    const isFixed = str.startsWith('$');
    const fixedVal = parseFloat(str.replace('$', '')) || 0;
    const pctVal = parseFloat(str) || 0;

    let updatedCount = 0;
    for (const id of ids) {
        const p = productsList.find(item => item.id === id);
        if (p) {
            if (isFixed) {
                p.priceMeLi = Math.round(fixedVal);
                p.priceMeLiPercent = p.price > 0 ? Math.round(((p.priceMeLi - p.price) / p.price) * 100) : 0;
            } else {
                p.priceMeLiPercent = pctVal;
                p.priceMeLi = Math.round(p.price * (1 + pctVal / 100));
            }
            p.updatedAt = new Date().toISOString();
            p.fechaModificacion = p.updatedAt;
            await saveSingleProductRecord(p);
            updatedCount++;
        }
    }

    alert(`Precio Mercado Libre actualizado en ${updatedCount} productos.`);
    clearBulkSelection();
    await initProductsView();
};

window.openBulkStatusPrompt = async function() {
    const ids = Array.from(selectedProductIds);
    if (ids.length === 0) return;

    const choice = confirm(`¿Deseas marcar como ACTIVOS los ${ids.length} productos seleccionados?\n\n[Aceptar] = Activar (Stock disponible)\n[Cancelar] = Marcar Sin Stock (Stock = 0)`);

    let updatedCount = 0;
    for (const id of ids) {
        const p = productsList.find(item => item.id === id);
        if (p) {
            if (choice) {
                if (p.stock <= 0) p.stock = 1;
            } else {
                p.stock = 0;
            }
            p.updatedAt = new Date().toISOString();
            p.fechaModificacion = p.updatedAt;
            await saveSingleProductRecord(p);
            updatedCount++;
        }
    }

    alert(`Estado actualizado en ${updatedCount} productos.`);
    clearBulkSelection();
    await initProductsView();
};

// ─── SINCRONIZACIÓN DIRECTA CON MERCADO LIBRE DESDE LA WEB ───────
window.syncWithMercadoLibreWeb = async function() {
    const btn = document.getElementById('btn-sync-meli-web');
    const originalHtml = btn ? btn.innerHTML : "Sincronizar Mercado Libre";
    
    if (productsList.length === 0) {
        alert("No hay productos cargados en el catálogo para sincronizar.");
        return;
    }

    if (!confirm(`¿Deseas iniciar la sincronización en tiempo real de ${productsList.length} productos con Mercado Libre?`)) {
        return;
    }

    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Sincronizando con Mercado Libre...';
    }

    const token = 'APP_USR-1747970079974544-072115-89ac0d6eee5dddd49885c412382f1318-648344334';
    let createdCount = 0;
    let updatedCount = 0;
    let errorCount = 0;

    let dollarRate = 1250;
    try {
        const rateRes = await fetch('https://dolarapi.com/v1/dolares/oficial');
        if (rateRes.ok) {
            const rateData = await rateRes.json();
            if (rateData && rateData.venta) dollarRate = parseFloat(rateData.venta);
        }
    } catch (e) {}

    for (const p of productsList) {
        const usdPrice = parseFloat(p.priceMeLi || p.price || 0);
        if (usdPrice <= 0) continue;

        // Convertir precio registrado en USD a Pesos ARS según la cotización actual
        const finalPriceARS = Math.max(1000, Math.round(usdPrice * dollarRate));

        let mlItemId = "";
        if (p.mercadolibreLink && p.mercadolibreLink.includes('MLA')) {
            const match = p.mercadolibreLink.match(/MLA-?(\d+)/i);
            if (match) mlItemId = `MLA${match[1]}`;
        }

        try {
            const pictures = (p.images && p.images.length > 0)
                ? p.images.filter(img => img.startsWith('http')).map(img => ({ source: img }))
                : [{ source: "https://casadruetto.com.ar/assets/img/casadruettologo1.png" }];

            if (mlItemId) {
                // ACTUALIZAR PUBLICACIÓN EXISTENTE (Precio, Stock e Imágenes)
                const res = await fetch(`https://api.mercadolibre.com/items/${mlItemId}`, {
                    method: 'PUT',
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        price: finalPriceARS,
                        available_quantity: Math.max(1, parseInt(p.stock) || 1),
                        pictures: pictures
                    })
                });
                if (res.ok) {
                    updatedCount++;
                } else {
                    errorCount++;
                }
            } else {
                // CREAR NUEVA PUBLICACIÓN CON PREDICCIÓN DINÁMICA DE CATEGORÍA
                let categoryId = "MLA388941";
                try {
                    const catRes = await fetch(`https://api.mercadolibre.com/sites/MLA/domain_discovery/search?q=${encodeURIComponent((p.name || '').substring(0, 50))}`, {
                        headers: { 'Authorization': `Bearer ${token}` }
                    });
                    if (catRes.ok) {
                        const catData = await catRes.json();
                        if (catData && catData.length > 0 && catData[0].category_id) {
                            categoryId = catData[0].category_id;
                        }
                    }
                } catch (catErr) {}

                const pictures = (p.images && p.images.length > 0)
                    ? p.images.filter(img => img.startsWith('http')).map(img => ({ source: img }))
                    : [{ source: "https://casadruetto.com.ar/assets/img/casadruettologo1.png" }];

                const buyingMode = (categoryId === "MLA80600" || (p.name || '').toLowerCase().includes('tractor') || (p.category || '').toLowerCase().includes('maquinaria')) ? "classified" : "buy_it_now";

                let title = p.name || 'Producto';
                if (title.length < 20) {
                    title = `${p.name || ''} Repuesto Agrícola ${p.brand || 'John Deere'} Cód ${p.code || ''}`;
                }
                title = title.substring(0, 60).trim();

                const itemData = {
                    title: title,
                    category_id: categoryId,
                    price: finalPriceARS,
                    currency_id: 'ARS',
                    available_quantity: Math.max(1, parseInt(p.stock) || 1),
                    buying_mode: buyingMode,
                    listing_type_id: buyingMode === 'buy_it_now' ? 'bronze' : 'free',
                    condition: p.condition === 'Nuevo' ? 'new' : 'used',
                    pictures: pictures.length > 0 ? pictures : [{ source: "https://casadruetto.com.ar/assets/img/casadruettologo1.png" }],
                    attributes: [
                        { id: 'BRAND', value_name: p.brand || 'John Deere' },
                        { id: 'MODEL', value_name: p.model || 'Estándar' },
                        { id: 'PART_NUMBER', value_name: p.code || p.id || '1001' },
                        { id: 'MANUFACTURER', value_name: p.brand || 'John Deere' },
                        { id: 'CROP_TYPE', value_name: 'Multicultivo' },
                        { id: 'REQUIRES_ASSEMBLY', value_name: 'No' }
                    ]
                };

                const res = await fetch('https://api.mercadolibre.com/items', {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(itemData)
                });

                if (res.ok) {
                    const data = await res.json();
                    if (data.permalink) {
                        p.mercadolibreLink = data.permalink;
                        p.updatedAt = new Date().toISOString();
            p.fechaModificacion = p.updatedAt;
            await saveSingleProductRecord(p);
                        createdCount++;
                    }
                } else {
                    errorCount++;
                }
            }
        } catch (err) {
            console.error(`Error sincronizando ${p.name} con MeLi:`, err);
            errorCount++;
        }
    }

    if (btn) {
        btn.disabled = false;
        btn.innerHTML = originalHtml;
    }

    alert(`✅ Sincronización Web con Mercado Libre finalizada:\n\n• Publicaciones Nuevas Creadas: ${createdCount}\n• Publicaciones Actualizadas: ${updatedCount}\n• Omisiones / Errores: ${errorCount}`);
    await initProductsView();
};

async function saveSingleProductRecord(p) {
    const nowIso = new Date().toISOString();
    if (!p.updatedAt) p.updatedAt = nowIso;
    p.fechaModificacion = p.updatedAt;

    if (useFirebase) {
        await setDoc(doc(db, "druetto_products", p.id), p);
    } else {
        await localDb.setDoc("products_overrides", p.id, p);
    }
}

// ─── CÁLCULOS DINÁMICOS DE PRECIO MELI EN FORMULARIO ──────────────
window.calculateMeLiPriceFromPercent = function() {
    const webPrice = parseFloat(document.getElementById('product-price').value) || 0;
    const percentEl = document.getElementById('product-price-meli-percent');
    const meliPriceEl = document.getElementById('product-price-meli');
    
    if (!percentEl || !meliPriceEl) return;
    const percent = parseFloat(percentEl.value);
    
    if (!isNaN(percent)) {
        meliPriceEl.value = Math.round(webPrice * (1 + percent / 100));
    }
};

window.calculatePercentFromMeLiPrice = function() {
    const webPrice = parseFloat(document.getElementById('product-price').value) || 0;
    const meliPrice = parseFloat(document.getElementById('product-price-meli').value) || 0;
    const percentEl = document.getElementById('product-price-meli-percent');

    if (!percentEl) return;
    if (webPrice > 0 && meliPrice > 0) {
        const pct = ((meliPrice - webPrice) / webPrice) * 100;
        percentEl.value = pct.toFixed(1);
    }
};

// Configurar el escuchador de selección de archivos locales
function setupFileInputListener() {
    const fileInput = document.getElementById('product-file-input');
    if (fileInput) {
        // Remover listeners previos para evitar duplicados
        const newFileInput = fileInput.cloneNode(true);
        fileInput.parentNode.replaceChild(newFileInput, fileInput);
        
        newFileInput.addEventListener('change', (e) => {
            const files = e.target.files;
            if (!files) return;
            for (let i = 0; i < files.length; i++) {
                localFilesToUpload.push(files[i]);
            }
            renderModalImages();
            newFileInput.value = ''; // Limpiar selector nativo
        });
    }
}

// Renderizar las miniaturas de imágenes del producto en el modal de edición
function renderModalImages() {
    const container = document.getElementById('product-images-container');
    const notice = document.getElementById('pending-upload-notice');
    if (!container) return;

    container.innerHTML = '';

    // Mostrar u ocultar el aviso según si hay imágenes locales listas
    if (notice) {
        notice.style.display = localFilesToUpload.length > 0 ? 'block' : 'none';
    }

    if (currentProductImages.length === 0 && localFilesToUpload.length === 0) {
        container.innerHTML = '<span style="color:var(--admin-text-muted); font-size:0.85rem; padding:0.5rem 0;">No hay imágenes seleccionadas. Elige archivos locales abajo.</span>';
        return;
    }

    // 1. Renderizar imágenes ya guardadas en la base de datos
    currentProductImages.forEach((img, idx) => {
        const div = document.createElement('div');
        div.style.cssText = 'position:relative; width:80px; height:80px; background:#0f172a; border:1px solid var(--admin-border); border-radius:6px; display:flex; align-items:center; justify-content:center; overflow:hidden; padding:4px;';

        const image = document.createElement('img');
        const displayUrl = img.startsWith('http') || img.startsWith('data:') || img.startsWith('../') ? img : '../' + img;
        image.src = displayUrl;
        image.style.cssText = 'width:100%; height:100%; object-fit:contain; border-radius:4px;';

        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.innerHTML = '✕';
        deleteBtn.title = 'Eliminar esta imagen';
        deleteBtn.style.cssText = 'position:absolute; top:3px; right:3px; width:18px; height:18px; border-radius:50%; background:rgba(239, 68, 68, 0.9); border:none; color:white; font-size:0.65rem; cursor:pointer; display:flex; align-items:center; justify-content:center; font-weight:bold; transition: background 0.2s;';

        deleteBtn.addEventListener('mouseover', () => { deleteBtn.style.background = '#dc2626'; });
        deleteBtn.addEventListener('mouseout', () => { deleteBtn.style.background = 'rgba(239, 68, 68, 0.9)'; });

        deleteBtn.addEventListener('click', (e) => {
            e.preventDefault();
            currentProductImages.splice(idx, 1);
            renderModalImages();
        });

        div.appendChild(image);
        div.appendChild(deleteBtn);
        container.appendChild(div);
    });

    // 2. Renderizar imágenes locales en cola (pendientes de subida)
    localFilesToUpload.forEach((file, idx) => {
        const div = document.createElement('div');
        div.style.cssText = 'position:relative; width:80px; height:80px; background:#0f172a; border:2px dashed #f59e0b; border-radius:6px; display:flex; align-items:center; justify-content:center; overflow:hidden; padding:4px;';

        const image = document.createElement('img');
        image.src = URL.createObjectURL(file);
        image.style.cssText = 'width:100%; height:100%; object-fit:contain; border-radius:4px; opacity:0.8;';

        // Etiqueta flotante "Por subir"
        const badge = document.createElement('span');
        badge.innerText = 'Por subir';
        badge.style.cssText = 'position:absolute; bottom:2px; left:2px; right:2px; background:rgba(245, 158, 11, 0.9); color:black; font-size:0.55rem; text-align:center; font-weight:bold; border-radius:2px; padding:1px 0; pointer-events:none;';

        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.innerHTML = '✕';
        deleteBtn.title = 'Quitar de la cola';
        deleteBtn.style.cssText = 'position:absolute; top:3px; right:3px; width:18px; height:18px; border-radius:50%; background:rgba(239, 68, 68, 0.9); border:none; color:white; font-size:0.65rem; cursor:pointer; display:flex; align-items:center; justify-content:center; font-weight:bold; transition: background 0.2s;';

        deleteBtn.addEventListener('mouseover', () => { deleteBtn.style.background = '#dc2626'; });
        deleteBtn.addEventListener('mouseout', () => { deleteBtn.style.background = 'rgba(239, 68, 68, 0.9)'; });

        deleteBtn.addEventListener('click', (e) => {
            e.preventDefault();
            localFilesToUpload.splice(idx, 1);
            renderModalImages();
        });

        div.appendChild(image);
        div.appendChild(badge);
        div.appendChild(deleteBtn);
        container.appendChild(div);
    });
}


// ─── ESTADO Y VARIABLES DE VISTA DE PRODUCTOS ─────────────────────
let currentAdminPage = 1;
let adminPageSize = 30;
let totalAdminPages = 1;
let filteredProducts = [];
let searchDebounceTimer = null;

window.currentAdminPage = currentAdminPage;
window.totalAdminPages = totalAdminPages;

// Detector de productos sin fotos reales (tienen solo el logo por defecto o ninguna)
function isProductWithoutRealImage(p) {
    if (!p || !p.images || !Array.isArray(p.images) || p.images.length === 0) return true;
    if (p.images.length === 1) {
        const img = (p.images[0] || '').toLowerCase();
        if (img.includes('casadruettologo1') || img.includes('casadruetto') || img.includes('logo')) {
            return true;
        }
    }
    return false;
}

function getProductDate(p) {
    if (!p) return null;
    const val = p.updatedAt || p.fechaModificacion || p.date;
    if (!val) return null;
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d;
}

function formatAdminDate(dateStr) {
    if (!dateStr) return '<span style="color:#94a3b8; font-size:0.75rem;">Sin fecha</span>';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '<span style="color:#94a3b8; font-size:0.75rem;">Sin fecha</span>';
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    const hours = String(d.getHours()).padStart(2, '0');
    const mins = String(d.getMinutes()).padStart(2, '0');
    return `${day}/${month}/${year} ${hours}:${mins}`;
}

async function initProductsView() {
    await loadAllData();
    populateCategoryDropdowns();
    window.applyAllAdminFilters();
}

function populateCategoryDropdowns() {
    const selects = [
        document.getElementById('product-category'),
        document.getElementById('adjust-category-filter'),
        document.getElementById('admin-filter-category')
    ];

    // Recolectar nombres únicos de categorías
    const allCatNames = new Set();
    if (Array.isArray(categoriesList)) {
        categoriesList.forEach(c => {
            if (c && c.name) allCatNames.add(c.name.trim());
        });
    }
    if (Array.isArray(productsList)) {
        productsList.forEach(p => {
            if (p && p.category && p.category.trim()) {
                allCatNames.add(p.category.trim());
            }
        });
    }

    const sortedCats = Array.from(allCatNames).sort((a, b) => a.localeCompare(b));

    selects.forEach(select => {
        if (!select) return;
        // Limpiar opciones previas excepto la primera
        while (select.options.length > 1) {
            select.remove(1);
        }
        sortedCats.forEach(catName => {
            const opt = document.createElement('option');
            opt.value = catName;
            opt.innerText = catName;
            select.appendChild(opt);
        });
    });
}

// ─── FILTROS Y BÚSQUEDA AVANZADA ──────────────────────────────────
window.onAdminSearchInput = function(val) {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
        window.applyAllAdminFilters();
    }, 150);
};

window.filterAdminProductsTable = function(val) {
    window.onAdminSearchInput(val);
};

window.onAdminDateFilterChange = function() {
    const select = document.getElementById('admin-filter-date');
    const customContainer = document.getElementById('admin-custom-date-container');
    if (select && customContainer) {
        customContainer.style.display = select.value === 'custom' ? 'flex' : 'none';
    }
    window.applyAllAdminFilters();
};

window.changeAdminPageSize = function(size) {
    adminPageSize = parseInt(size, 10) || 30;
    currentAdminPage = 1;
    window.renderAdminProducts();
};

window.resetAdminFilters = function() {
    const searchEl = document.getElementById('admin-product-search');
    const imgEl = document.getElementById('admin-filter-image');
    const dateEl = document.getElementById('admin-filter-date');
    const catEl = document.getElementById('admin-filter-category');
    const sortEl = document.getElementById('admin-filter-sort');
    const dateFromEl = document.getElementById('admin-date-from');
    const dateToEl = document.getElementById('admin-date-to');
    const customContainer = document.getElementById('admin-custom-date-container');

    if (searchEl) searchEl.value = '';
    if (imgEl) imgEl.value = 'all';
    if (dateEl) dateEl.value = 'all';
    if (catEl) catEl.value = 'all';
    if (sortEl) sortEl.value = 'updated-desc';
    if (dateFromEl) dateFromEl.value = '';
    if (dateToEl) dateToEl.value = '';
    if (customContainer) customContainer.style.display = 'none';

    window.applyAllAdminFilters();
};

window.applyAllAdminFilters = function() {
    const searchEl = document.getElementById('admin-product-search');
    const imgEl = document.getElementById('admin-filter-image');
    const dateEl = document.getElementById('admin-filter-date');
    const catEl = document.getElementById('admin-filter-category');
    const sortEl = document.getElementById('admin-filter-sort');
    const dateFromEl = document.getElementById('admin-date-from');
    const dateToEl = document.getElementById('admin-date-to');
    const badgeInfo = document.getElementById('admin-filter-badge-info');

    const query = searchEl ? searchEl.value.toLowerCase().trim() : '';
    const imgFilter = imgEl ? imgEl.value : 'all';
    const dateFilter = dateEl ? dateEl.value : 'all';
    const catFilter = catEl ? catEl.value : 'all';
    const sortOption = sortEl ? sortEl.value : 'updated-desc';
    const dateFrom = dateFromEl ? dateFromEl.value : '';
    const dateTo = dateToEl ? dateToEl.value : '';

    const hasActiveFilters = query !== '' || imgFilter !== 'all' || dateFilter !== 'all' || catFilter !== 'all' || dateFrom !== '' || dateTo !== '';
    if (badgeInfo) {
        badgeInfo.style.display = hasActiveFilters ? 'inline-flex' : 'none';
    }

    const now = new Date();

    filteredProducts = productsList.filter(p => {
        // 1. Búsqueda por texto (Nombre, SKU, Marca, Categoría)
        if (query) {
            const name = (p.name || '').toLowerCase();
            const code = (p.code || p.id || '').toLowerCase();
            const brand = (p.brand || '').toLowerCase();
            const cat = (p.category || '').toLowerCase();
            if (!name.includes(query) && !code.includes(query) && !brand.includes(query) && !cat.includes(query)) {
                return false;
            }
        }

        // 2. Filtro 1: Imágenes (Sin fotos vs Con fotos)
        if (imgFilter === 'no-image') {
            if (!isProductWithoutRealImage(p)) return false;
        } else if (imgFilter === 'with-image') {
            if (isProductWithoutRealImage(p)) return false;
        }

        // 3. Filtro Categoría
        if (catFilter && catFilter !== 'all') {
            if ((p.category || '').toLowerCase() !== catFilter.toLowerCase()) return false;
        }

        // 4. Filtro 2: Fecha de Modificación
        if (dateFilter !== 'all') {
            const pDate = getProductDate(p);
            if (!pDate) return false;

            if (dateFilter === 'today') {
                if (pDate.toDateString() !== now.toDateString()) return false;
            } else if (dateFilter === 'last_7_days') {
                const diffDays = (now.getTime() - pDate.getTime()) / (1000 * 60 * 60 * 24);
                if (diffDays < 0 || diffDays > 7) return false;
            } else if (dateFilter === 'last_30_days') {
                const diffDays = (now.getTime() - pDate.getTime()) / (1000 * 60 * 60 * 24);
                if (diffDays < 0 || diffDays > 30) return false;
            } else if (dateFilter === 'custom') {
                if (dateFrom) {
                    const from = new Date(dateFrom + 'T00:00:00');
                    if (pDate < from) return false;
                }
                if (dateTo) {
                    const to = new Date(dateTo + 'T23:59:59');
                    if (pDate > to) return false;
                }
            }
        }

        return true;
    });

    // Ordenamiento
    filteredProducts.sort((a, b) => {
        switch (sortOption) {
            case 'updated-desc': {
                const da = getProductDate(a)?.getTime() || 0;
                const db = getProductDate(b)?.getTime() || 0;
                return db - da;
            }
            case 'updated-asc': {
                const da = getProductDate(a)?.getTime() || 0;
                const db = getProductDate(b)?.getTime() || 0;
                return da - db;
            }
            case 'name-asc':
                return (a.name || '').localeCompare(b.name || '');
            case 'name-desc':
                return (b.name || '').localeCompare(a.name || '');
            case 'price-desc':
                return (parseFloat(b.price) || 0) - (parseFloat(a.price) || 0);
            case 'price-asc':
                return (parseFloat(a.price) || 0) - (parseFloat(b.price) || 0);
            case 'stock-asc':
                return (parseInt(a.stock) || 0) - (parseInt(b.stock) || 0);
            default:
                return 0;
        }
    });

    currentAdminPage = 1;
    totalAdminPages = Math.ceil(filteredProducts.length / adminPageSize) || 1;
    window.currentAdminPage = currentAdminPage;
    window.totalAdminPages = totalAdminPages;

    window.renderAdminProducts();
};

window.goToAdminPage = function(pageNum) {
    if (isNaN(pageNum)) return;
    if (pageNum < 1) pageNum = 1;
    if (pageNum > totalAdminPages) pageNum = totalAdminPages;
    currentAdminPage = pageNum;
    window.currentAdminPage = currentAdminPage;
    window.renderAdminProducts();
    
    const tableEl = document.getElementById('admin-products-table');
    if (tableEl) {
        tableEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
};

window.loadNextSequentialChunk = function() {
    if (currentAdminPage >= totalAdminPages) return;
    currentAdminPage++;
    window.currentAdminPage = currentAdminPage;
    window.renderAdminProducts(true); // true = append secuencial
};

// Compatibilidad con código anterior
window.renderProductsTable = function(itemsToRender) {
    if (itemsToRender && Array.isArray(itemsToRender)) {
        filteredProducts = itemsToRender;
        currentAdminPage = 1;
        totalAdminPages = Math.ceil(filteredProducts.length / adminPageSize) || 1;
        window.renderAdminProducts();
    } else {
        window.applyAllAdminFilters();
    }
};

// ─── RENDERIZADO SECUENCIAL Y PAGINADO EN DOM ─────────────────────
window.renderAdminProducts = function(isAppend = false) {
    const tbody = document.getElementById('admin-products-tbody');
    if (!tbody) return;

    if (!isAppend) {
        tbody.innerHTML = '';
    }

    if (filteredProducts.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="9" style="text-align:center; color:#64748b; padding:3rem 1rem;">
                    <i class="fas fa-search" style="font-size:2rem; color:#cbd5e1; margin-bottom:0.75rem; display:block;"></i>
                    <strong style="font-size:1rem; color:#334155;">No se encontraron productos coincidentes.</strong>
                    <p style="font-size:0.85rem; margin-top:0.35rem; color:#64748b;">Prueba cambiando el término de búsqueda o restableciendo los filtros.</p>
                    <button class="btn btn-secondary" onclick="window.resetAdminFilters()" style="margin-top:0.75rem; padding:0.4rem 0.85rem; font-size:0.82rem;">
                        <i class="fas fa-rotate-left"></i> Restablecer Filtros
                    </button>
                </td>
            </tr>
        `;
        updatePaginationUI(0, 0, 0);
        return;
    }

    const startIndex = (currentAdminPage - 1) * adminPageSize;
    const endIndex = Math.min(startIndex + adminPageSize, filteredProducts.length);
    const chunk = filteredProducts.slice(startIndex, endIndex);

    const fragment = document.createDocumentFragment();

    chunk.forEach(p => {
        const tr = document.createElement('tr');
        const isChecked = selectedProductIds.has(p.id);
        const withoutPhoto = isProductWithoutRealImage(p);

        const imgRaw = p.images?.[0] ? p.images[0] : 'assets/img/casadruettologo1.png';
        const imgUrl = (imgRaw.startsWith('http') || imgRaw.startsWith('data:') || imgRaw.startsWith('../')) 
            ? imgRaw 
            : '../' + imgRaw.replace(/^\//, '');

        const meLiPrice = (p.priceMeLi !== undefined && p.priceMeLi !== null && p.priceMeLi > 0) ? p.priceMeLi : p.price;
        const meLiDiffPct = p.price > 0 ? Math.round(((meLiPrice - p.price) / p.price) * 100) : 0;
        const meLiBadge = meLiDiffPct > 0 
            ? `<br><small style="color:#eab308; font-weight:700;">+${meLiDiffPct}% MeLi</small>`
            : meLiDiffPct < 0 
            ? `<br><small style="color:#ef4444; font-weight:700;">${meLiDiffPct}% MeLi</small>`
            : `<br><small style="color:#64748b; font-size:0.75rem;">(Mismo precio)</small>`;

        const dateFormatted = formatAdminDate(p.updatedAt || p.fechaModificacion);

        const photoBadge = withoutPhoto 
            ? `<div style="font-size:0.65rem; color:#b45309; font-weight:700; margin-top:3px; background:#fef3c7; border:1px solid #fde68a; border-radius:3px; padding:1px 3px; text-align:center;" title="No tiene fotos reales cargadas"><i class="fas fa-exclamation-triangle"></i> Sin foto</div>`
            : (p.images && p.images.length > 1 
                ? `<div style="font-size:0.65rem; color:#15803d; font-weight:700; margin-top:3px; background:#dcfce7; border:1px solid #bbf7d0; border-radius:3px; padding:1px 3px; text-align:center;"><i class="fas fa-images"></i> ${p.images.length} fotos</div>`
                : `<div style="font-size:0.65rem; color:#0284c7; font-weight:700; margin-top:3px; background:#e0f2fe; border:1px solid #bae6fd; border-radius:3px; padding:1px 3px; text-align:center;"><i class="fas fa-camera"></i> 1 foto</div>`
            );

        tr.innerHTML = `
            <td style="text-align:center;">
                <input type="checkbox" class="product-select-checkbox" value="${p.id}" ${isChecked ? 'checked' : ''} onchange="window.onProductCheckboxChange(this)" style="width:16px; height:16px; cursor:pointer;">
            </td>
            <td style="text-align:center; vertical-align:middle; width:70px;">
                <div style="display:inline-block; text-align:center;">
                    <img src="${imgUrl}" alt="" style="width:45px; height:45px; object-fit:contain; background:#ffffff; border:1px solid var(--admin-border); border-radius:4px; display:block; margin:0 auto;" onerror="this.src='../assets/img/casadruettologo1.png'">
                    ${photoBadge}
                </div>
            </td>
            <td>
                <strong style="color:#0f172a; font-size:0.92rem;">${escapeHtml(p.name || 'Sin Nombre')}</strong>
                <div style="margin-top:2px; font-size:0.8rem; color:var(--admin-text-muted);">
                    <span>SKU: <strong style="color:#334155;">${escapeHtml(p.code || p.id)}</strong></span>
                    ${p.brand ? ` &bull; <span>${escapeHtml(p.brand)}</span>` : ''}
                </div>
                <div style="margin-top:3px; font-size:0.75rem; color:#64748b;">
                    <i class="far fa-clock" style="margin-right:3px;"></i> Modificado: <strong>${dateFormatted}</strong>
                </div>
            </td>
            <td><strong style="color:#0f172a;">$${Number(p.price || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></td>
            <td><strong style="color:#b45309;">$${Number(meLiPrice || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>${meLiBadge}</td>
            <td><span style="font-size:0.85rem; color:#334155; font-weight:600;">${escapeHtml(p.category || '-')}</span></td>
            <td><strong style="color:${p.stock > 0 ? '#0f172a' : '#ef4444'};">${p.stock}</strong></td>
            <td>
                <span class="status-badge ${p.stock > 0 ? 'success' : 'danger'}" style="font-size:0.75rem; padding:0.25rem 0.5rem;">
                    ${p.stock > 0 ? 'Activo' : 'Sin Stock'}
                </span>
            </td>
            <td style="text-align:center;">
                <div class="admin-actions-cell" style="justify-content:center;">
                    <button class="admin-btn-action" onclick="openProductEditModal('${p.id}')" title="Editar Producto"><i class="fas fa-edit"></i></button>
                    <button class="admin-btn-action delete-btn" onclick="deleteProductAction('${p.id}')" title="Eliminar"><i class="fas fa-trash"></i></button>
                </div>
            </td>
        `;
        fragment.appendChild(tr);
    });

    tbody.appendChild(fragment);

    const displayStart = isAppend ? 1 : (startIndex + 1);
    const displayEnd = endIndex;
    updatePaginationUI(displayStart, displayEnd, filteredProducts.length);
    updateBulkSelectionUI();
};

function updatePaginationUI(start, end, total) {
    const countInfo = document.getElementById('admin-products-count-info');
    const pagSummary = document.getElementById('pagination-summary');
    const inputJump = document.getElementById('input-page-jump');
    const spanTotal = document.getElementById('span-total-pages');
    const btnFirst = document.getElementById('btn-page-first');
    const btnPrev = document.getElementById('btn-page-prev');
    const btnNext = document.getElementById('btn-page-next');
    const btnLast = document.getElementById('btn-page-last');
    const btnLoadMore = document.getElementById('btn-load-more');

    const formattedTotal = total.toLocaleString('es-AR');

    if (countInfo) {
        if (total === 0) {
            countInfo.innerHTML = `<i class="fas fa-boxes-stacked" style="color:var(--admin-accent); margin-right:4px;"></i> 0 productos encontrados`;
        } else {
            countInfo.innerHTML = `<i class="fas fa-boxes-stacked" style="color:var(--admin-accent); margin-right:4px;"></i> Mostrando ${start} - ${end} de ${formattedTotal} productos`;
        }
    }

    if (pagSummary) {
        pagSummary.innerText = `Página ${currentAdminPage} de ${totalAdminPages} (${formattedTotal} productos)`;
    }

    if (inputJump) {
        inputJump.value = currentAdminPage;
        inputJump.max = totalAdminPages;
    }

    if (spanTotal) {
        spanTotal.innerText = totalAdminPages;
    }

    if (btnFirst) btnFirst.disabled = currentAdminPage <= 1;
    if (btnPrev) btnPrev.disabled = currentAdminPage <= 1;
    if (btnNext) btnNext.disabled = currentAdminPage >= totalAdminPages;
    if (btnLast) btnLast.disabled = currentAdminPage >= totalAdminPages;

    if (btnLoadMore) {
        const remaining = total - end;
        if (remaining > 0) {
            btnLoadMore.style.display = 'inline-flex';
            btnLoadMore.innerHTML = `<i class="fas fa-plus-circle" style="color:#0284c7; margin-right:4px;"></i> Cargar siguientes ${Math.min(adminPageSize, remaining)} (${remaining} restantes)`;
        } else {
            btnLoadMore.style.display = 'none';
        }
    }
}

function escapeHtml(text) {
    if (!text) return '';
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}


// Abrir Modal Crear
window.openProductCreateModal = function () {
    document.getElementById('modal-title').innerText = "Nuevo Producto";
    document.getElementById('product-form').reset();
    document.getElementById('product-id').value = "";
    document.getElementById('product-price-meli').value = "";
    document.getElementById('product-price-meli-percent').value = "";
    currentProductImages = [];
    localFilesToUpload = [];
    renderModalImages();
    setupFileInputListener();
    activeSpecs = {};
    renderSpecsBuilder();
    toggleProductModal(true);
};

// Abrir Modal Editar
window.openProductEditModal = function (id) {
    const p = productsList.find(x => x.id === id);
    if (!p) return;

    document.getElementById('modal-title').innerText = "Editar Producto";
    document.getElementById('product-id').value = p.id;
    document.getElementById('product-name').value = p.name;
    document.getElementById('product-code').value = p.code;
    document.getElementById('product-desc').value = p.desc;
    document.getElementById('product-price').value = p.price;
    document.getElementById('product-category').value = p.category;
    document.getElementById('product-brand').value = p.brand || '';
    document.getElementById('product-condition').value = p.condition;
    document.getElementById('product-stock').value = p.stock;

    const meLiPrice = p.priceMeLi !== undefined && p.priceMeLi !== null ? p.priceMeLi : p.price;
    const meLiPercent = p.priceMeLiPercent !== undefined && p.priceMeLiPercent !== null ? p.priceMeLiPercent : (p.price > 0 ? Math.round(((meLiPrice - p.price) / p.price) * 100) : 0);
    
    document.getElementById('product-price-meli').value = meLiPrice || "";
    document.getElementById('product-price-meli-percent').value = meLiPercent !== 0 ? meLiPercent : "0";
    
    currentProductImages = p.images ? [...p.images] : [];
    localFilesToUpload = [];
    renderModalImages();
    setupFileInputListener();
    
    document.getElementById('product-images').value = p.images?.join(', ') || '';
    document.getElementById('product-ml-link').value = p.mercadolibreLink || '';

    activeSpecs = p.specs ? { ...p.specs } : {};
    renderSpecsBuilder();
    toggleProductModal(true);
};

// Toggle Modal
window.toggleProductModal = function (open) {
    const modal = document.getElementById('product-modal');
    if (modal) {
        if (open) modal.classList.add('open');
        else modal.classList.remove('open');
    }
};

// Guardar Producto (Crear/Editar)
window.saveProductForm = async function () {
    const saveBtn = document.getElementById('btn-save-product');
    const cancelBtn = document.getElementById('btn-cancel-product');
    const originalSaveHtml = saveBtn ? saveBtn.innerHTML : "Guardar Cambios";

    // Bloquear UI
    if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Subiendo...';
    }
    if (cancelBtn) cancelBtn.disabled = true;

    const id = document.getElementById('product-id').value;
    const name = document.getElementById('product-name').value;
    const code = document.getElementById('product-code').value;
    const desc = document.getElementById('product-desc').value;
    const price = parseFloat(document.getElementById('product-price').value) || 0;
    const priceMeLi = parseFloat(document.getElementById('product-price-meli').value) || price;
    const priceMeLiPercent = parseFloat(document.getElementById('product-price-meli-percent').value) || 0;
    const category = document.getElementById('product-category').value;
    const brand = document.getElementById('product-brand').value;
    const condition = document.getElementById('product-condition').value;
    const stock = parseInt(document.getElementById('product-stock').value) || 0;
    const imagesStr = document.getElementById('product-images').value;
    const mercadolibreLink = document.getElementById('product-ml-link').value;

    const uploadedImages = [];

    // Subir imágenes locales acumuladas en la cola a Cloudinary
    if (localFilesToUpload.length > 0) {
        const progressContainer = document.getElementById('upload-progress-container');
        const statusText = document.getElementById('upload-status-text');

        if (progressContainer) progressContainer.style.display = 'block';

        try {
            for (let i = 0; i < localFilesToUpload.length; i++) {
                const file = localFilesToUpload[i];
                if (statusText) statusText.innerText = `Subiendo imagen ${i + 1} de ${localFilesToUpload.length}...`;

                const fd = new FormData();
                fd.append('file', file);
                fd.append('upload_preset', CLOUDINARY_PRESET);

                const res = await fetch(CLOUDINARY_URL, {
                    method: 'POST',
                    body: fd
                });

                if (!res.ok) throw new Error(`Error en subida de imagen a Cloudinary (Status: ${res.status})`);

                const data = await res.json();
                if (data.secure_url) {
                    uploadedImages.push(data.secure_url);
                }
            }
            localFilesToUpload = []; // Limpiar cola tras subida exitosa
        } catch (uploadErr) {
            console.error("Error al subir imágenes a Cloudinary:", uploadErr);
            alert("Ocurrió un error al subir alguna de las imágenes locales. Se continuará guardando el producto con las imágenes ya subidas.");
        } finally {
            if (progressContainer) progressContainer.style.display = 'none';
        }
    }

    const images = [...currentProductImages, ...uploadedImages];

    // Capturar specs de las filas
    const specRows = document.querySelectorAll('.specs-builder-row');
    const specs = {};
    specRows.forEach(row => {
        const key = row.querySelector('.spec-key-input').value.trim();
        const val = row.querySelector('.spec-val-input').value.trim();
        if (key && val) specs[key] = val;
    });

    const nowIso = new Date().toISOString();
    const productData = {
        name,
        code,
        desc,
        price,
        priceMeLi,
        priceMeLiPercent,
        category,
        brand,
        condition,
        stock,
        images,
        specs,
        mercadolibreLink,
        updatedAt: nowIso,
        fechaModificacion: nowIso
    };

    // Cambiar estado a Guardando
    if (saveBtn) {
        saveBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Guardando...';
    }

    try {
        if (useFirebase) {
            const docId = id || doc(collection(db, "druetto_products")).id;
            await setDoc(doc(db, "druetto_products", docId), productData);
            await deleteDoc(doc(db, "druetto_deleted_products", docId)).catch(() => {});
        } else {
            const docId = id || "prod_" + Date.now();
            await localDb.setDoc("products_overrides", docId, productData);
            await localDb.deleteDoc("deleted_products", docId);
        }
        alert("Producto guardado con éxito.");
        toggleProductModal(false);
        await initProductsView();
    } catch (e) {
        console.error("Error al guardar producto:", e);
        alert("Error al guardar en base de datos: " + e.message + "\n\n(Si estás usando extensiones bloqueadoras de publicidad o escudos de privacidad, desactívalas temporalmente para esta página, ya que pueden bloquear la conexión con la base de datos de Firebase).");
    } finally {
        // Habilitar UI
        if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.innerHTML = originalSaveHtml;
        }
        if (cancelBtn) cancelBtn.disabled = false;
    }
};

// Eliminar Producto
window.deleteProductAction = async function (id) {
    if (!confirm("¿Está seguro de que desea eliminar este producto?")) return;
    try {
        const prodToDelete = productsList.find(p => p.id === id);
        const codeToDelete = prodToDelete ? prodToDelete.code : '';
        const deletedRecord = {
            id: id,
            code: codeToDelete,
            name: prodToDelete ? prodToDelete.name : '',
            deletedAt: new Date().toISOString()
        };

        if (useFirebase) {
            await deleteDoc(doc(db, "druetto_products", id));
            await setDoc(doc(db, "druetto_deleted_products", id), deletedRecord);
        } else {
            await localDb.deleteDoc("products", id);
            await localDb.deleteDoc("products_overrides", id);
            await localDb.setDoc("deleted_products", id, deletedRecord);
        }

        // Remover de la lista local en memoria inmediatamente
        productsList = productsList.filter(p => p.id !== id);
        if (window.filteredProducts) {
            window.filteredProducts = window.filteredProducts.filter(p => p.id !== id);
        }
        if (window.allAdminProducts) {
            window.allAdminProducts = window.allAdminProducts.filter(p => p.id !== id);
        }

        alert("Producto eliminado con éxito.");
        await initProductsView();
    } catch (e) {
        console.error("Error al eliminar producto:", e);
        alert("Error al eliminar producto: " + e.message);
    }
};

// Constructor de Ficha Técnica (Specs) en Modal
function renderSpecsBuilder() {
    const container = document.getElementById('specs-builder-container');
    if (!container) return;

    container.innerHTML = '';

    const entries = Object.entries(activeSpecs);
    if (entries.length === 0) {
        // Fila vacía inicial
        addSpecRow('', '');
    } else {
        entries.forEach(([k, v]) => {
            addSpecRow(k, v);
        });
    }
}

window.addSpecRow = function (key = '', val = '') {
    const container = document.getElementById('specs-builder-container');
    if (!container) return;

    const div = document.createElement('div');
    div.className = 'specs-builder-row';
    div.innerHTML = `
        <input type="text" placeholder="Especificación (ej: Motor)" class="spec-key-input" value="${key}">
        <input type="text" placeholder="Detalle (ej: John Deere 4 cil)" class="spec-val-input" value="${val}">
        <button class="admin-btn-action delete-btn" onclick="this.closest('.specs-builder-row').remove();" style="height:40px;"><i class="fas fa-trash"></i></button>
    `;
    container.appendChild(div);
};

// ─── C. IMPORTAR / EXPORTAR CATÁLOGO MASIVO (CSV) ────────────────
window.exportCatalogCSV = function () {
    if (productsList.length === 0) {
        alert("No hay productos en el catálogo para exportar.");
        return;
    }

    let csvContent = "data:text/csv;charset=utf-8,";
    // Encabezado
    csvContent += "Codigo,Nombre,Categoria,Marca,Condicion,Precio,Stock,ImagenesUrls,Descripcion\n";

    productsList.forEach(p => {
        const descEscaped = p.desc ? p.desc.replace(/"/g, '""') : '';
        const nameEscaped = p.name ? p.name.replace(/"/g, '""') : '';
        const imgUrls = p.images?.join(';') || '';

        csvContent += `"${p.code}","${nameEscaped}","${p.category}","${p.brand || ''}","${p.condition}",${p.price},${p.stock},"${imgUrls}","${descEscaped}"\n`;
    });

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `catalogo_casa_druetto_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
};

// Procesar importación CSV
window.handleCSVImport = function (event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async function (e) {
        const text = e.target.result;
        await parseAndImportProducts(text);
    };
    reader.readAsText(file);
};

async function parseAndImportProducts(csvText) {
    const lines = csvText.split('\n');
    if (lines.length <= 1) {
        alert("El archivo CSV está vacío.");
        return;
    }

    let importedCount = 0;
    let updatedCount = 0;

    // Saltar encabezado
    for (let i = 1; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;

        // Parsing básico de CSV respetando comillas
        const matches = line.match(/(".*?"|[^",\s]+)(?=\s*,|\s*$)/g) || [];
        const cleanFields = matches.map(f => f.replace(/^"|"$/g, '').trim());

        if (cleanFields.length < 5) continue;

        const code = cleanFields[0];
        const name = cleanFields[1];
        const category = cleanFields[2];
        const brand = cleanFields[3] || '';
        const condition = cleanFields[4] || 'Nuevo';
        const price = parseFloat(cleanFields[5]) || 0;
        const stock = parseInt(cleanFields[6]) || 0;
        const images = cleanFields[7] ? cleanFields[7].split(';') : [];
        const desc = cleanFields[8] || '';

        const productData = {
            name,
            code,
            category,
            brand,
            condition,
            price,
            stock,
            images,
            desc,
            specs: {},
            mercadolibreLink: ""
        };

        // Buscar si ya existe por código
        const existing = productsList.find(p => p.code === code);

        try {
            if (useFirebase) {
                const docId = existing ? existing.id : doc(collection(db, "druetto_products")).id;
                await setDoc(doc(db, "druetto_products", docId), productData);
            } else {
                const docId = existing ? existing.id : "prod_" + Date.now() + "_" + i;
                await localDb.setDoc("products_overrides", docId, productData);
            }

            if (existing) updatedCount++;
            else importedCount++;
        } catch (err) {
            console.error("Error al importar línea:", line, err);
        }
    }

    alert(`Planilla procesada con éxito:\n\n• Productos Nuevos Creados: ${importedCount}\n• Productos Actualizados: ${updatedCount}`);
    await initProductsView();
};

// ─── D. ACTUALIZACIÓN MASIVA DE PRECIOS ──────────────────────────
window.applyBulkPriceAdjustment = async function () {
    const category = document.getElementById('adjust-category-filter').value;
    const pct = parseFloat(document.getElementById('adjust-percentage').value) || 0;

    if (pct === 0) {
        alert("Por favor ingrese un porcentaje distinto de cero.");
        return;
    }

    let targets = [...productsList];
    if (category !== 'all') {
        targets = targets.filter(p => p.category === category);
    }

    if (targets.length === 0) {
        alert("No se encontraron productos elegibles para ajustar.");
        return;
    }

    const confirmMsg = `¿Está seguro de que desea ajustar los precios de ${targets.length} productos en un ${pct}%?`;
    if (!confirm(confirmMsg)) return;

    let successCount = 0;
    const factor = 1 + (pct / 100);

    for (const p of targets) {
        p.price = Math.round(p.price * factor);
        try {
            if (useFirebase) {
                await setDoc(doc(db, "druetto_products", p.id), p);
            } else {
                await localDb.setDoc("products", p.id, p);
            }
            successCount++;
        } catch (e) {
            console.error(`Error al ajustar precio de ${p.code}:`, e);
        }
    }

    alert(`Precios actualizados con éxito en ${successCount} productos.`);
    await initProductsView();
};

// ─── E. CATEGORIES VIEW ────────────────────────────────────────────
async function initCategoriesView() {
    await loadAllData();
    renderCategoriesTable();
}

function renderCategoriesTable() {
    const tbody = document.getElementById('admin-categories-tbody');
    if (!tbody) return;

    tbody.innerHTML = '';

    if (categoriesList.length === 0) {
        // Si no hay categorías, precargar unas por defecto
        const defaultCats = [
            { id: "cat_maq", name: "Maquinaria Agrícola", slug: "maquinaria" },
            { id: "cat_agp", name: "Agricultura de Precisión", slug: "precision" },
            { id: "cat_rep", name: "Repuestos y Accesorios", slug: "repuestos" },
            { id: "cat_dro", name: "Drones DJI", slug: "drones" }
        ];
        categoriesList = defaultCats;
        if (!useFirebase) localDb.setCollection("categories", defaultCats);
    }

    categoriesList.forEach(c => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong>${c.name}</strong></td>
            <td>/${c.slug}</td>
            <td>
                <div class="admin-actions-cell">
                    <button class="admin-btn-action delete-btn" onclick="deleteCategoryAction('${c.id}')"><i class="fas fa-trash"></i></button>
                </div>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

window.addNewCategory = async function () {
    const name = document.getElementById('new-cat-name').value.trim();
    if (!name) return;

    const slug = name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, '-').replace(/[^a-z0-9\-]/g, '');
    const newCat = {
        name,
        slug
    };

    try {
        if (useFirebase) {
            await addDoc(collection(db, "druetto_categories"), newCat);
        } else {
            const id = "cat_" + Date.now();
            await localDb.setDoc("categories", id, newCat);
        }
        document.getElementById('new-cat-name').value = '';
        await initCategoriesView();
    } catch (e) {
        alert("Error: " + e.message);
    }
};

window.deleteCategoryAction = async function (id) {
    if (!confirm("¿Desea borrar esta categoría?")) return;
    try {
        if (useFirebase) {
            await deleteDoc(doc(db, "druetto_categories", id));
        } else {
            await localDb.deleteDoc("categories", id);
        }
        await initCategoriesView();
    } catch (e) {
        alert("Error: " + e.message);
    }
};

// ─── F. CONFIGURATION VIEW ─────────────────────────────────────────
function initConfigView() {
    const config = localStorage.getItem('druetto_config');
    const emailField = document.getElementById('conf-email');
    if (emailField) emailField.value = 'casadruettosa@gmail.com';

    if (config) {
        try {
            const data = JSON.parse(config);
            if (emailField && data.email) emailField.value = data.email;
            document.getElementById('conf-wa').value = data.whatsappNumber || '';
            document.getElementById('conf-address').value = data.address || '';
            document.getElementById('conf-bank').value = data.bankDetails || '';
            document.getElementById('conf-mp-token').value = data.mpToken || '';
        } catch (e) { }
    }
}

window.saveConfigForm = function () {
    const email = document.getElementById('conf-email')?.value.trim() || 'casadruettosa@gmail.com';
    const whatsappNumber = document.getElementById('conf-wa').value.trim();
    const address = document.getElementById('conf-address').value.trim();
    const bankDetails = document.getElementById('conf-bank').value.trim();
    const mpToken = document.getElementById('conf-mp-token').value.trim();

    const data = {
        email,
        whatsappNumber,
        address,
        bankDetails,
        mpToken
    };

    localStorage.setItem('druetto_config', JSON.stringify(data));
    alert("Configuración comercial guardada con éxito.");
};

// ─── UTILS: LOAD DATA FROM BACKEND ───────────────────────────────
async function loadAllData() {
    try {
        // Cargar SEED_PRODUCTS en memoria de forma instantánea
        const { SEED_PRODUCTS } = await import('./products.js?v=2.1');

        if (useFirebase) {
            // Firestore
            try {
                const catSnap = await getDocs(collection(db, "druetto_categories"));
                categoriesList = catSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }));

                // Consultar eliminados para evitar resurrecciones de productos borrados
                let deletedRecords = [];
                try {
                    const delSnap = await getDocs(collection(db, "druetto_deleted_products"));
                    deletedRecords = delSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                } catch (delErr) {
                    console.warn("[Admin] Error cargando eliminados de Firestore:", delErr);
                }
                const deletedIds = new Set(deletedRecords.map(d => d.id).filter(Boolean));
                const deletedCodes = new Set(deletedRecords.map(d => d.code).filter(Boolean));

                const prodSnap = await getDocs(collection(db, "druetto_products"));
                if (!prodSnap.empty) {
                    const fbMap = new Map();
                    prodSnap.forEach(doc => fbMap.set(doc.id, { id: doc.id, ...doc.data() }));
                    productsList = SEED_PRODUCTS
                        .filter(p => !deletedIds.has(p.id) && !(p.code && deletedCodes.has(p.code)))
                        .map(p => fbMap.get(p.id) || p);
                    
                    const seedIds = new Set(SEED_PRODUCTS.map(p => p.id));
                    prodSnap.forEach(doc => {
                        if (!seedIds.has(doc.id) && !deletedIds.has(doc.id)) {
                            const data = doc.data();
                            if (!(data.code && deletedCodes.has(data.code))) {
                                productsList.unshift({ id: doc.id, ...data });
                            }
                        }
                    });
                } else {
                    productsList = SEED_PRODUCTS.filter(p => !deletedIds.has(p.id) && !(p.code && deletedCodes.has(p.code)));
                }
            } catch (fbErr) {
                console.warn("[Firebase] Error consultando Firestore, usando catálogo base:", fbErr);
                productsList = [...SEED_PRODUCTS];
            }
        } else {
            // Modo Local (Respaldo)
            try {
                categoriesList = await localDb.getCollection("categories");
            } catch(e) { categoriesList = []; }
            try {
                ordersList = await localDb.getCollection("orders");
            } catch(e) { ordersList = []; }

            // Cargar overrides locales (solo productos modificados por el admin para no saturar los 5MB de localStorage)
            let overrides = [];
            try {
                overrides = await localDb.getCollection("products_overrides");
            } catch(e) { overrides = []; }

            let deletedRecords = [];
            try {
                deletedRecords = await localDb.getCollection("deleted_products");
            } catch(e) { deletedRecords = []; }
            const deletedIds = new Set(deletedRecords.map(d => d.id).filter(Boolean));
            const deletedCodes = new Set(deletedRecords.map(d => d.code).filter(Boolean));

            const overrideMap = new Map();
            overrides.forEach(p => overrideMap.set(p.id, p));

            productsList = SEED_PRODUCTS
                .filter(p => !deletedIds.has(p.id) && !(p.code && deletedCodes.has(p.code)))
                .map(p => overrideMap.has(p.id) ? { ...p, ...overrideMap.get(p.id) } : p);

            // Agregar productos nuevos que fueron creados localmente y no estaban en SEED
            const seedIds = new Set(SEED_PRODUCTS.map(p => p.id));
            overrides.forEach(p => {
                if (!seedIds.has(p.id) && !deletedIds.has(p.id) && !(p.code && deletedCodes.has(p.code))) {
                    productsList.unshift(p);
                }
            });
        }

        // Categorías por defecto si no existen
        if (!categoriesList || categoriesList.length === 0) {
            categoriesList = [
                { id: "cat_maq", name: "Maquinaria Agrícola", slug: "maquinaria" },
                { id: "cat_agp", name: "Agricultura de Precisión", slug: "precision" },
                { id: "cat_rep", name: "Repuestos y Accesorios", slug: "repuestos" },
                { id: "cat_dro", name: "Drones DJI", slug: "drones" },
                { id: "cat_cor", name: "Corte y Cosecha", slug: "corte" },
                { id: "cat_bul", name: "Bulonería y Ferretería", slug: "buloneria" },
                { id: "cat_man", name: "Mangueras y Cañerías", slug: "mangueras" },
                { id: "cat_tra", name: "Transmisión y Engranajes", slug: "transmision" },
                { id: "cat_rod", name: "Rodamientos", slug: "rodamientos" },
                { id: "cat_hid", name: "Hidráulica y Bombas", slug: "hidraulica" },
                { id: "cat_ret", name: "Retenes y Juntas", slug: "retenes" }
            ];
        }

    } catch (e) {
        console.error("Global data loading error:", e);
        try {
            const { SEED_PRODUCTS } = await import('./products.js?v=2.1');
            productsList = [...SEED_PRODUCTS];
        } catch (e2) {}
    }
}


// ─── F. SINCRONIZAR PRECIOS Y PRODUCTOS DESDE CÓDIGO (PRODUCTS.JS) ──
window.syncPricesFromCode = async function() {
    const alertFn = window.showWebAlert || ((t, m) => alert(`${t}: ${m}`));
    const confirmFn = window.showWebConfirm || ((t, m, ok) => { if (confirm(`${t}\n\n${m}`)) ok(); });

    if (productsList.length === 0) {
        alertFn("Catálogo Vacío", "El catálogo local está vacío. Espere a que carguen los productos.", "info");
        return;
    }
    
    // Importar SEED_PRODUCTS
    let SEED_PRODUCTS;
    try {
        const prodModule = await import('./products.js?v=2.1');
        SEED_PRODUCTS = prodModule.SEED_PRODUCTS;
    } catch (e) {
        console.error("Error al importar products.js:", e);
        alertFn("Error", "Error al cargar los productos de products.js.", "error");
        return;
    }

    // Cargar productos eliminados para no reinsertarlos ni actualizarlos
    let deletedRecords = [];
    try {
        if (useFirebase) {
            const delSnap = await getDocs(collection(db, "druetto_deleted_products"));
            deletedRecords = delSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        } else {
            deletedRecords = await localDb.getCollection("deleted_products");
        }
    } catch (e) {
        console.warn("Error al cargar lista de eliminados:", e);
    }

    const deletedIds = new Set(deletedRecords.map(d => d.id).filter(Boolean));
    const deletedCodes = new Set(deletedRecords.map(d => d.code).filter(Boolean));

    // Filtrar desactualizados y nuevos
    const updates = [];
    const newProducts = [];
    
    for (const localProduct of SEED_PRODUCTS) {
        if (deletedIds.has(localProduct.id) || (localProduct.code && deletedCodes.has(localProduct.code))) {
            continue;
        }

        const dbProduct = productsList.find(p => p.code === localProduct.code || p.id === localProduct.id);
        if (dbProduct) {
            const priceChanged = dbProduct.price !== localProduct.price;
            const localImgs = localProduct.images || [];
            const dbImgs = dbProduct.images || [];
            const imagesChanged = JSON.stringify(localImgs) !== JSON.stringify(dbImgs);
            
            if (priceChanged || imagesChanged) {
                updates.push({ dbProduct, localProduct, priceChanged, imagesChanged });
            }
        } else {
            newProducts.push(localProduct);
        }
    }

    if (updates.length === 0 && newProducts.length === 0) {
        alertFn("Sincronización Completa", "La base de datos ya está completamente sincronizada con el código local.", "info");
        return;
    }

    let confirmMsg = "Se encontraron los siguientes cambios pendientes:\n";
    if (updates.length > 0) {
        confirmMsg += `• ${updates.length} productos con precios o imágenes desactualizados.\n`;
    }
    if (newProducts.length > 0) {
        confirmMsg += `• ${newProducts.length} productos nuevos para agregar.\n`;
    }
    confirmMsg += `\n¿Desea aplicar estos cambios ahora?`;

    confirmFn("Confirmar Sincronización", confirmMsg, async () => {
        let updateCount = 0;
        let insertCount = 0;

        for (const item of updates) {
            const p = item.dbProduct;
            p.price = item.localProduct.price;
            p.images = item.localProduct.images;
            p.desc = item.localProduct.desc;
            p.brand = item.localProduct.brand;
            p.category = item.localProduct.category;

            try {
                if (useFirebase) {
                    await setDoc(doc(db, "druetto_products", p.id), p).catch(() => {});
                }
                await localDb.setDoc("products", p.id, p).catch(() => {});
                updateCount++;
            } catch (e) {
                updateCount++;
            }
        }

        for (const p of newProducts) {
            try {
                if (useFirebase) {
                    await setDoc(doc(db, "druetto_products", p.id), p).catch(() => {});
                }
                await localDb.setDoc("products", p.id, p).catch(() => {});
                if (!productsList.find(x => x.id === p.id)) {
                    productsList.push(p);
                }
                insertCount++;
            } catch (e) {
                if (!productsList.find(x => x.id === p.id)) {
                    productsList.push(p);
                }
                insertCount++;
            }
        }

        alertFn(
            "Sincronización Finalizada",
            `Se han procesado correctamente todos los productos:\n\n• Productos actualizados: ${updateCount}\n• Productos nuevos agregados: ${insertCount}`,
            "success",
            async () => {
                await initProductsView();
            }
        );
    });
};

// ─── EXPORTAR CATÁLOGO META / WHATSAPP (CSV) ────────────────────────
window.exportMetaWhatsAppCSV = function() {
    const rateInput = document.getElementById('meta-usd-rate');
    let usdRate = rateInput ? parseFloat(rateInput.value) : 1520;
    if (isNaN(usdRate) || usdRate <= 0) usdRate = 1520;

    if (!productsList || productsList.length === 0) {
        if (typeof webAlert !== 'undefined') {
            webAlert("Exportador Meta", "No hay productos cargados en la base para exportar.", "warning");
        } else {
            alert("No hay productos cargados en la base para exportar.");
        }
        return;
    }

    const headers = ['id', 'title', 'description', 'availability', 'condition', 'price', 'link', 'image_link', 'additional_image_link', 'brand', 'category', 'custom_label_0'];
    const rows = [headers.join(',')];

    const conditionMap = {
        'nuevo': 'new',
        'usado': 'used',
        'restaurado': 'refurbished',
        'reacondicionado': 'refurbished'
    };

    const domain = "https://casadruetto.com.ar";

    const formatAbsoluteImageUrl = (img) => {
        if (!img) return `${domain}/assets/img/casadruettologo1.png`;
        const str = String(img).trim();
        if (str.startsWith('http://') || str.startsWith('https://')) return str;
        const clean = str.replace(/^\.\.\//, '').replace(/^\//, '');
        return `${domain}/${clean}`;
    };

    productsList.forEach(p => {
        const id = p.id || p.code || '';
        if (!id) return;

        const title = `"${(p.name || '').replace(/"/g, '""')}"`;
        const desc = `"${(p.desc || p.name || '').replace(/[\r\n\t]+/g, ' ').replace(/"/g, '""')}"`;
        const stock = parseInt(p.stock) || 0;
        const availability = stock > 0 ? 'in stock' : 'out of stock';
        
        const condRaw = (p.condition || 'nuevo').toLowerCase().trim();
        const condition = conditionMap[condRaw] || 'new';

        const basePrice = parseFloat(p.price) || 0;
        const finalPrice = (basePrice * usdRate).toFixed(2);
        const priceStr = `"${finalPrice} ARS"`;

        const link = `"${domain}/producto-detalle.html?id=${encodeURIComponent(id)}"`;

        const images = p.images || [];
        const mainImage = images.length > 0 ? `"${formatAbsoluteImageUrl(images[0])}"` : `"${domain}/assets/img/casadruettologo1.png"`;
        const extraImages = images.length > 1 ? `"${images.slice(1).map(formatAbsoluteImageUrl).join(',')}"` : '""';

        const brand = `"${(p.brand || 'John Deere').replace(/"/g, '""')}"`;
        const category = `"${(p.category || 'Repuestos').replace(/"/g, '""')}"`;
        const customLabel = `"Precio Base: USD ${basePrice.toFixed(2)}"`;

        rows.push([id, title, desc, availability, condition, priceStr, link, mainImage, extraImages, brand, category, customLabel].join(','));
    });

    const csvContent = "\uFEFF" + rows.join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `meta_catalog_feed_${usdRate}ARS.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    if (typeof webAlert !== 'undefined') {
        webAlert("Catálogo Exportado", `Se descargó el archivo 'meta_catalog_feed_${usdRate}ARS.csv' con ${productsList.length} productos convertidos a ARS ($${usdRate}).`, "success");
    }
};

window.syncMetaWhatsAppCloudinary = async function() {
    const rateInput = document.getElementById('meta-usd-rate');
    let usdRate = rateInput ? parseFloat(rateInput.value) : 1520;
    if (isNaN(usdRate) || usdRate <= 0) usdRate = 1520;

    if (!productsList || productsList.length === 0) {
        if (typeof webAlert !== 'undefined') {
            webAlert("Catálogo WhatsApp", "No hay productos cargados en la base para sincronizar.", "warning");
        } else {
            alert("No hay productos cargados en la base para sincronizar.");
        }
        return;
    }

    const syncBtn = document.getElementById('btn-sync-meta-cloudinary');
    if (syncBtn) {
        syncBtn.disabled = true;
        syncBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Sincronizando Nube...';
    }

    try {
        const headers = ['id', 'title', 'description', 'availability', 'condition', 'price', 'link', 'image_link', 'additional_image_link', 'brand', 'category', 'custom_label_0'];
        const rows = [headers.join(',')];

        const conditionMap = {
            'nuevo': 'new',
            'usado': 'used',
            'restaurado': 'refurbished',
            'reacondicionado': 'refurbished'
        };

        const domain = "https://casadruetto.com.ar";

        const formatAbsoluteImageUrl = (img) => {
            if (!img) return `${domain}/assets/img/casadruettologo1.png`;
            const str = String(img).trim();
            if (str.startsWith('http://') || str.startsWith('https://')) return str;
            const clean = str.replace(/^\.\.\//, '').replace(/^\//, '');
            return `${domain}/${clean}`;
        };

        productsList.forEach(p => {
            const id = p.id || p.code || '';
            if (!id) return;

            const title = `"${(p.name || '').replace(/"/g, '""')}"`;
            const desc = `"${(p.desc || p.name || '').replace(/[\r\n\t]+/g, ' ').replace(/"/g, '""')}"`;
            const stock = parseInt(p.stock) || 0;
            const availability = stock > 0 ? 'in stock' : 'out of stock';
            
            const condRaw = (p.condition || 'nuevo').toLowerCase().trim();
            const condition = conditionMap[condRaw] || 'new';

            const basePrice = parseFloat(p.price) || 0;
            const finalPrice = (basePrice * usdRate).toFixed(2);
            const priceStr = `"${finalPrice} ARS"`;

            const link = `"${domain}/producto-detalle.html?id=${encodeURIComponent(id)}"`;

            const images = p.images || [];
            const mainImage = images.length > 0 ? `"${formatAbsoluteImageUrl(images[0])}"` : `"${domain}/assets/img/casadruettologo1.png"`;
            const extraImages = images.length > 1 ? `"${images.slice(1).map(formatAbsoluteImageUrl).join(',')}"` : '""';

            const brand = `"${(p.brand || 'John Deere').replace(/"/g, '""')}"`;
            const category = `"${(p.category || 'Repuestos').replace(/"/g, '""')}"`;
            const customLabel = `"Precio Base: USD ${basePrice.toFixed(2)}"`;

            rows.push([id, title, desc, availability, condition, priceStr, link, mainImage, extraImages, brand, category, customLabel].join(','));
        });

        const csvContent = "\uFEFF" + rows.join('\n');
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });

        const formData = new FormData();
        formData.append('file', blob, 'meta_catalog_feed.csv');
        formData.append('upload_preset', 'druetto_preset');
        formData.append('public_id', 'meta_catalog_feed.csv');

        const response = await fetch('https://api.cloudinary.com/v1_1/doissrwhj/raw/upload', {
            method: 'POST',
            body: formData
        });

        const data = await response.json();

        if (response.ok) {
            if (typeof webAlert !== 'undefined') {
                webAlert("WhatsApp Sincronizado", `¡Catálogo de ${productsList.length} productos actualizado en la nube con éxito! (Dólar: $${usdRate}). Meta Commerce leerá estos datos automáticamente.`, "success");
            } else {
                alert(`¡Catálogo de ${productsList.length} productos actualizado en la nube con éxito! (Dólar: $${usdRate})`);
            }
        } else {
            throw new Error(data.error?.message || "Error al subir a Cloudinary");
        }
    } catch (error) {
        console.error("Error al actualizar catálogo Meta:", error);
        if (typeof webAlert !== 'undefined') {
            webAlert("Error de Sincronización", "No se pudo actualizar el catálogo en la nube: " + error.message, "error");
        } else {
            alert("Error al actualizar catálogo: " + error.message);
        }
    } finally {
        if (syncBtn) {
            syncBtn.disabled = false;
            syncBtn.innerHTML = '<i class="fas fa-cloud-upload-alt"></i> Actualizar en Nube (WhatsApp)';
        }
    }
};
