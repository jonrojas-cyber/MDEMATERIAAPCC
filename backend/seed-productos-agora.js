// SIEMBRA DE PRODUCTOS DE VENTA DE ÁGORA (idempotente, por lote con flag).
//
// El conector de Ágora empareja cada línea vendida con un producto de Control M
// por `clave`/`nombre`/`id`/`agora_ref` (minúsculas). Si no lo encuentra, BLOQUEA
// el ticket (no cuenta ni descuenta stock). Control M tenía muy pocos productos,
// así que casi todo lo que se vende en Ágora quedaba bloqueado.
//
// Aquí se crean los artículos del catálogo de Ágora (nombre EXACTO + PVP reales,
// transcritos del back-office) que aún no existen en Control M. NO se inventa
// escandallo: se crean con `ingredientes: []`, así el ticket deja de bloquearse
// y la venta se registra; el descuento de stock por producto se vincula después.
// UPSERT por id + no duplica si ya existe un producto con esa clave/nombre.

const store = require("./data-store");

// Catálogo de venta de Ágora (id Ágora informativo · nombre exacto · categoría · PVP €).
// Matcha latte NO se incluye: ya existe en Control M (prod-005) con su escandallo.
const CATALOGO = [
  ["Espresso", "bebida", 1.80], ["Lungo", "bebida", 1.90], ["Americano", "bebida", 1.90],
  ["Cortado", "bebida", 2.00], ["Flatwhite", "bebida", 2.20], ["Capuccino", "bebida", 2.20],
  ["Latte", "bebida", 2.60], ["Iced Latte", "bebida", 2.80], ["Coldbrew", "bebida", 3.50],
  ["Leche de avena", "bebida", 0.40], ["Leche de coco", "bebida", 0.40], ["Leche fresca", "bebida", 0.00],
  ["Crunch origen", "comida", 5.20], ["Crunch equilibrio", "comida", 6.50], ["Crunch colección", "comida", 7.50],
  ["Tosta origen", "comida", 3.50], ["Tosta equilibrio", "comida", 4.80], ["Tosta colección", "comida", 4.50],
  ["Dulce origen", "comida", 2.40], ["Dulce equilibrio", "comida", 3.20], ["Dulce colección", "comida", 3.80],
  ["Iced matcha origen", "bebida", 3.60], ["Etiopía", "bebida", 0.30], ["Brasil", "bebida", 0.00],
  ["Limonada origen", "bebida", 3.00], ["Limonada equilibrio", "bebida", 3.00], ["Limonada colección", "bebida", 3.00],
  ["Zumo materia", "bebida", 3.50], ["Earl grey", "bebida", 1.80], ["Manzanilla", "bebida", 1.80],
  ["Té verde", "bebida", 1.80], ["Menta", "bebida", 1.80], ["Leche sin lactosa", "bebida", 0.00],
  ["Iced matcha equilibrio", "bebida", 4.00], ["Iced matcha colección", "bebida", 4.00],
  ["Dulce de leche", "comida", 0.00], ["Pistacho", "comida", 0.00], ["Sirope de chai", "bebida", 0.00],
  ["Sirope de caramelo salado", "bebida", 0.00], ["Agua", "bebida", 1.00],
  ["Jamón braseado y queso Edam", "comida", 1.20],
];

function slug(s) {
  return String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

const FLAG = "productos_agora_seed_v1";

// Costes de materia REALES por unidad (€, neto), donde el sistema los tiene.
// Hoy solo las tostas del LAB (suma de su escandallo). NO se inventan los demás:
// los productos sin coste real se quedan con coste 0 hasta cargar su dato real.
//   Tosta Origen   = 0,30+0,38+0,30+0,01 = 0,99 €
//   Tosta Colección= 0,30+0,42+0,35+0,20+0,16 = 1,43 €
const COSTES_REALES = [
  { id: "prod-agora-tosta-origen", coste_materia: 0.99 },
  { id: "prod-agora-tosta-coleccion", coste_materia: 1.43 },
];
const FLAG_COSTES = "productos_agora_costes_v1";

// Altas posteriores del catálogo de Ágora (aparecieron en el export de precios):
// Ices americano (id 49) y México descafeinado (id 50). Sin coste inventado.
const CATALOGO_EXTRA = [
  ["Ices americano", "bebida", 0],
  ["MÉXICO DESCAFEINADO", "bebida", 0],
];
const FLAG_EXTRA = "productos_agora_seed_v2_extra";

// Ágora vende "Matcha latte" (a secas) pero en Control M solo quedaron variantes
// ("Matcha Latte · entera/coco…") y el plano dejó de casar → sus tickets se
// bloqueaban. Se crea el "Matcha latte" exacto con su escandallo (mismo criterio
// que la cocina: 2,5 g matcha + 180 ml leche fresca, PVP 3,30). Sin duplicar: si
// ya existe un producto que se llame así, no se crea.
const MATCHA_LATTE = {
  id: "prod-agora-matcha-latte", clave: "Matcha latte", nombre: "Matcha latte", agora_ref: "Matcha latte",
  categoria: "bebida", descripcion: "Matcha latte (casa con Ágora)", precio_venta: 3.50, activo: true,
  ingredientes: [{ materia_id: "mat-matcha", cantidad: 2.5 }, { materia_id: "mat-leche-fresca", cantidad: 180 }],
  origen: "agora",
};
const FLAG_MATCHA = "productos_agora_matcha_latte_v2";

// AJUSTE DE PRECIOS a la carta nueva (noviembre 2026, de la fundadora). La siembra
// de arriba solo CREA artículos que faltan y NUNCA pisa el PVP de uno que ya
// existe; en producción estos productos ya existían con el PVP viejo, así que el
// cambio de carta no llegaba. Este bloque fija el PVP nuevo UNA sola vez (flag),
// SOLO en los productos que cambian (el resto no se toca, así se respeta cualquier
// PVP que edites a mano). Mismos números que el CATALOGO de arriba (fuente única).
const PRECIOS_CARTA_NOV2026 = [
  ["Capuccino", 2.20], ["Iced Latte", 2.80],
  ["Crunch origen", 5.20], ["Crunch equilibrio", 6.50], ["Crunch colección", 7.50],
  ["Tosta colección", 4.50],
  ["Dulce origen", 2.40], ["Dulce equilibrio", 3.20],
  ["Limonada origen", 3.00], ["Limonada equilibrio", 3.00], ["Limonada colección", 3.00],
  ["Matcha latte", 3.50],
];
const FLAG_PRECIOS = "productos_precios_carta_nov2026";

// CORRECCIONES puntuales de PVP mal cargados en un lote anterior. Como el Bloque 5
// ya corrió en producción (su flag impide repetirlo), cambiar su lista no basta:
// esta corrección lleva su PROPIO flag y pisa SOLO el/los productos indicados.
//   · Crunch colección: se cargó 6,50 € por error; el PVP final (fundadora) es 7,50 €.
const CORRECCIONES_PVP = [
  ["Crunch colección", 7.50],
];
const FLAG_CORRECCIONES = "productos_precios_correccion_v1_crunch_coleccion_750";

// Aplica el lote sobre el store dado (inyectable para tests). Idempotente por flag.
// No duplica: si ya existe un producto cuya clave/nombre coincide (sin distinguir
// mayúsculas) con el de Ágora, se salta.
function aplicar(st) {
  const cfg = st.readAll("config") || [];
  const hechos = new Set(cfg.filter((c) => c && c.id).map((c) => c.id));
  const costeById = {}; COSTES_REALES.forEach((c) => { costeById[c.id] = c.coste_materia; });

  let creados = 0, costesTocados = 0, precios = 0, ranAny = false;

  // Bloque 1 · crear los artículos del catálogo que faltan (nombre exacto + PVP).
  if (!hechos.has(FLAG)) {
    const yaHay = new Set();
    (st.readAll("productos") || []).forEach((p) => {
      [p.clave, p.nombre, p.agora_ref].forEach((k) => { if (k) yaHay.add(String(k).toLowerCase()); });
    });
    CATALOGO.forEach(([nombre, categoria, pvp]) => {
      if (yaHay.has(nombre.toLowerCase())) return; // ya existe (p. ej. Matcha latte)
      const id = "prod-agora-" + slug(nombre);
      const prod = {
        id, clave: nombre, nombre, agora_ref: nombre,
        categoria, descripcion: "Alta automática desde el catálogo de Ágora",
        precio_venta: pvp, activo: true,
        ingredientes: [],                 // sin escandallo inventado (se vincula después)
        origen: "agora", creado_en: new Date().toISOString(),
      };
      if (costeById[id] != null) prod.coste_materia = costeById[id]; // coste real conocido
      if (st.findById("productos", id)) st.update("productos", id, prod);
      else st.insert("productos", prod);
      yaHay.add(nombre.toLowerCase());
      creados++;
    });
    st.insert("config", { id: FLAG, hecho: true, fecha: new Date().toISOString() });
    ranAny = true;
  }

  // Bloque 3 (independiente) · altas posteriores del catálogo de Ágora.
  if (!hechos.has(FLAG_EXTRA)) {
    const yaHay = new Set();
    (st.readAll("productos") || []).forEach((p) => {
      [p.clave, p.nombre, p.agora_ref].forEach((k) => { if (k) yaHay.add(String(k).toLowerCase()); });
    });
    CATALOGO_EXTRA.forEach(([nombre, categoria, pvp]) => {
      if (yaHay.has(nombre.toLowerCase())) return;
      const id = "prod-agora-" + slug(nombre);
      const prod = {
        id, clave: nombre, nombre, agora_ref: nombre,
        categoria, descripcion: "Alta automática desde el catálogo de Ágora",
        precio_venta: pvp, activo: true, ingredientes: [],
        origen: "agora", creado_en: new Date().toISOString(),
      };
      if (st.findById("productos", id)) st.update("productos", id, prod);
      else st.insert("productos", prod);
      yaHay.add(nombre.toLowerCase());
      creados++;
    });
    st.insert("config", { id: FLAG_EXTRA, hecho: true, fecha: new Date().toISOString() });
    ranAny = true;
  }

  // Bloque 4 (independiente) · GARANTIZA un producto "Matcha latte" que case con
  // Ágora. Fuerza el alta por id (upsert): si el "Matcha latte" plano no existe o
  // no casaba, este SIEMPRE existe con agora_ref="Matcha latte" → deja de bloquear.
  // Si ya hubiera otro "Matcha latte" que case, este es inofensivo (un ticket casa
  // una sola vez, se cuenta una sola vez).
  if (!hechos.has(FLAG_MATCHA)) {
    const row = { ...MATCHA_LATTE, creado_en: new Date().toISOString() };
    if (st.findById("productos", MATCHA_LATTE.id)) st.update("productos", MATCHA_LATTE.id, row);
    else { st.insert("productos", row); creados++; }
    st.insert("config", { id: FLAG_MATCHA, hecho: true, fecha: new Date().toISOString() });
    ranAny = true;
  }

  // Bloque 2 (independiente) · carga los costes de materia reales conocidos sobre
  // productos ya existentes (p. ej. en un despliegue posterior). No inventa nada.
  if (!hechos.has(FLAG_COSTES)) {
    COSTES_REALES.forEach((c) => {
      if (st.findById("productos", c.id)) { st.update("productos", c.id, { coste_materia: c.coste_materia }); costesTocados++; }
    });
    st.insert("config", { id: FLAG_COSTES, hecho: true, fecha: new Date().toISOString() });
    ranAny = true;
  }

  // Bloque 5 (independiente) · AJUSTE DE PRECIOS de la carta nov-2026 sobre los
  // productos que YA existen en producción. Casa por id derivado del nombre o por
  // nombre/clave/agora_ref normalizados (sin acentos, minúsculas); actualiza TODAS
  // las coincidencias por si hay variantes heredadas (p. ej. un "Matcha latte"
  // antiguo + el de Ágora). Solo toca los que cambian. Idempotente por flag.
  if (!hechos.has(FLAG_PRECIOS)) {
    const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
    const productos = st.readAll("productos") || [];
    PRECIOS_CARTA_NOV2026.forEach(([nombre, precio]) => {
      const idEsperado = "prod-agora-" + slug(nombre);
      const n = norm(nombre);
      productos.forEach((p) => {
        const casa = p.id === idEsperado || [p.clave, p.nombre, p.agora_ref].some((k) => norm(k) === n);
        if (casa && Number(p.precio_venta) !== precio) {
          st.update("productos", p.id, { precio_venta: precio });
          precios++;
        }
      });
    });
    st.insert("config", { id: FLAG_PRECIOS, hecho: true, fecha: new Date().toISOString() });
    ranAny = true;
  }

  // Bloque 6 (independiente) · CORRECCIONES puntuales de PVP mal cargados en un lote
  // anterior cuyo flag ya impide repetirlo (en producción el Bloque 5 ya corrió, así
  // que cambiar su lista no basta). Misma lógica de casado que el Bloque 5 (id
  // derivado o nombre/clave/agora_ref normalizados). Solo toca lo listado. Por flag.
  if (!hechos.has(FLAG_CORRECCIONES)) {
    const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
    const productos = st.readAll("productos") || [];
    CORRECCIONES_PVP.forEach(([nombre, precio]) => {
      const idEsperado = "prod-agora-" + slug(nombre);
      const n = norm(nombre);
      productos.forEach((p) => {
        const casa = p.id === idEsperado || [p.clave, p.nombre, p.agora_ref].some((k) => norm(k) === n);
        if (casa && Number(p.precio_venta) !== precio) {
          st.update("productos", p.id, { precio_venta: precio });
          precios++;
        }
      });
    });
    st.insert("config", { id: FLAG_CORRECCIONES, hecho: true, fecha: new Date().toISOString() });
    ranAny = true;
  }

  return { creados, costes: costesTocados, precios, ranAny };
}

async function seedProductosAgora() {
  try {
    const { creados, costes, precios, ranAny } = aplicar(store);
    if (ranAny) { await store.flush(); console.log(`Seed productos Ágora · ${creados} creados · ${costes} con coste real · ${precios} precio(s) de carta ajustado(s).`); }
  } catch (e) {
    console.error("No se pudieron sembrar los productos de Ágora:", e.message);
  }
}

module.exports = { seedProductosAgora, aplicar, CATALOGO, FLAG, COSTES_REALES, FLAG_COSTES, PRECIOS_CARTA_NOV2026, FLAG_PRECIOS, CORRECCIONES_PVP, FLAG_CORRECCIONES };
