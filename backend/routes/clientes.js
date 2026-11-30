// CLIENTES · CRM + fidelización. Alta de cliente, identificación por código (QR),
// acreditar puntos por compra y canjearlos por descuento, y analítica (solo
// dirección). El cálculo de puntos vive SOLO en backend/puntos.js (fuente única).
// Roles: el equipo da de alta y atiende (gana/canjea puntos); la ANALÍTICA con datos
// personales agregados (nacionalidad, cumpleaños, gustos) es solo de dirección.

const express = require("express");
const store = require("../data-store");
const puntos = require("../puntos");

const router = express.Router();

function esAdmin(req) { return !!(req.user && req.user.rol === "admin"); }

// Código público del cliente (para su QR). 8 caracteres SIN ambigüedad (sin 0/O/1/I).
const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function nuevoCodigo() {
  let c = "";
  for (let i = 0; i < 8; i++) c += ALFABETO[Math.floor(Math.random() * ALFABETO.length)];
  return c;
}
function codigoUnico(st) {
  const existentes = new Set((st.readAll("clientes") || []).map((c) => c.codigo));
  let c = nuevoCodigo(), intentos = 0;
  while (existentes.has(c) && intentos < 50) { c = nuevoCodigo(); intentos++; }
  return c;
}

// Mes (1-12) de un cumpleaños en "YYYY-MM-DD" o "MM-DD". 0 si no hay dato válido.
function mesCumple(cumple) {
  const s = String(cumple || "");
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return Number(s.slice(5, 7));
  if (/^\d{2}-\d{2}$/.test(s)) return Number(s.slice(0, 2));
  return 0;
}

function limpiarGustos(g) {
  if (!Array.isArray(g)) return undefined;
  return g.map((x) => String(x).trim()).filter(Boolean).slice(0, 30);
}

// Campos editables del cliente, saneados. Nunca toca puntos/saldo (eso va por sus
// rutas propias, para no duplicar la fuente del saldo).
function camposDe(body) {
  const c = {};
  if (body.nombre != null) c.nombre = String(body.nombre).trim().slice(0, 120);
  if (body.telefono != null) c.telefono = String(body.telefono).trim().slice(0, 40);
  if (body.email != null) c.email = String(body.email).trim().slice(0, 120);
  if (body.cumpleanos != null) c.cumpleanos = String(body.cumpleanos).trim().slice(0, 10);
  if (body.nacionalidad != null) c.nacionalidad = String(body.nacionalidad).trim().slice(0, 60);
  if (body.idioma != null) c.idioma = String(body.idioma).trim().slice(0, 40);
  if (body.notas != null) c.notas = String(body.notas).trim().slice(0, 500);
  const g = limpiarGustos(body.gustos); if (g) c.gustos = g;
  if (body.consentimiento && typeof body.consentimiento === "object") {
    c.consentimiento = {
      datos: !!body.consentimiento.datos,
      marketing: !!body.consentimiento.marketing,
      fecha: new Date().toISOString(),
    };
  }
  if (body.activo != null) c.activo = !!body.activo;
  return c;
}

// Añade a un cliente el valor en € de su saldo de puntos (regla única).
function decorar(c) {
  const r = puntos.reglas();
  return { ...c, valor_descuento: puntos.valorEuros(c.puntos || 0, r), regla: r };
}

// GET /api/clientes?q=... — lista / búsqueda (admin y equipo: ambos atienden al cliente).
router.get("/", (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  let lista = (store.readAll("clientes") || []).filter((c) => c.activo !== false);
  if (q) {
    lista = lista.filter((c) =>
      [c.nombre, c.telefono, c.email, c.codigo].some((x) => String(x || "").toLowerCase().includes(q)));
  }
  lista.sort((a, b) => (b.puntos || 0) - (a.puntos || 0));
  res.json(lista.map(decorar));
});

// GET /api/clientes/analitica — CRM agregado (SOLO dirección): nacionalidad, cumples
// del mes, gustos top, mejores clientes. Datos personales agregados → admin-only.
router.get("/analitica", (req, res) => {
  if (!esAdmin(req)) return res.status(403).json({ error: "Solo dirección ve la analítica de clientes." });
  const lista = (store.readAll("clientes") || []).filter((c) => c.activo !== false);
  const porNac = {};
  lista.forEach((c) => { const n = c.nacionalidad || "—"; porNac[n] = (porNac[n] || 0) + 1; });
  const mes = new Date().getMonth() + 1;
  const cumplesMes = lista.filter((c) => mesCumple(c.cumpleanos) === mes)
    .map((c) => ({ nombre: c.nombre, cumpleanos: c.cumpleanos }));
  const gustos = {};
  lista.forEach((c) => (c.gustos || []).forEach((g) => { gustos[g] = (gustos[g] || 0) + 1; }));
  res.json({
    total_clientes: lista.length,
    puntos_en_circulacion: lista.reduce((s, c) => s + (c.puntos || 0), 0),
    por_nacionalidad: Object.entries(porNac).map(([k, v]) => ({ nacionalidad: k, n: v })).sort((a, b) => b.n - a.n),
    cumples_mes: cumplesMes,
    top_gustos: Object.entries(gustos).map(([k, v]) => ({ gusto: k, n: v })).sort((a, b) => b.n - a.n).slice(0, 20),
    top_clientes: lista.slice().sort((a, b) => (b.total_gastado || 0) - (a.total_gastado || 0)).slice(0, 10)
      .map((c) => ({ nombre: c.nombre, total_gastado: c.total_gastado || 0, puntos: c.puntos || 0, visitas: c.visitas || 0 })),
  });
});

// GET /api/clientes/codigo/:codigo — identificar al cliente por su QR (admin y equipo).
router.get("/codigo/:codigo", (req, res) => {
  const cod = String(req.params.codigo || "").trim().toUpperCase();
  const c = (store.readAll("clientes") || []).find((x) => String(x.codigo || "").toUpperCase() === cod && x.activo !== false);
  if (!c) return res.status(404).json({ error: "Cliente no encontrado." });
  res.json(decorar(c));
});

// GET /api/clientes/:id — detalle (admin y equipo).
router.get("/:id", (req, res) => {
  const c = store.findById("clientes", req.params.id);
  if (!c || c.activo === false) return res.status(404).json({ error: "Cliente no encontrado." });
  res.json(decorar(c));
});

// POST /api/clientes — alta (admin y equipo). Genera código único para su QR.
router.post("/", (req, res) => {
  const d = camposDe(req.body || {});
  if (!d.nombre) return res.status(400).json({ error: "Indica el nombre del cliente." });
  const cliente = {
    id: store.nextId("cli", "clientes"),
    codigo: codigoUnico(store),
    nombre: d.nombre,
    telefono: d.telefono || "", email: d.email || "",
    cumpleanos: d.cumpleanos || "", nacionalidad: d.nacionalidad || "", idioma: d.idioma || "",
    gustos: d.gustos || [], notas: d.notas || "",
    consentimiento: d.consentimiento || { datos: false, marketing: false, fecha: null },
    puntos: 0, total_gastado: 0, visitas: 0, activo: true,
    creado_en: new Date().toISOString(), creado_por: (req.user && req.user.nombre) || "",
  };
  store.insert("clientes", cliente);
  res.status(201).json(decorar(cliente));
});

// PUT /api/clientes/:id — editar datos (admin y equipo).
router.put("/:id", (req, res) => {
  const existe = store.findById("clientes", req.params.id);
  if (!existe) return res.status(404).json({ error: "Cliente no encontrado." });
  const d = camposDe(req.body || {});
  if (d.nombre === "") return res.status(400).json({ error: "El nombre no puede quedar vacío." });
  const act = store.update("clientes", req.params.id, { ...d, actualizado_en: new Date().toISOString() });
  res.json(decorar(act));
});

// POST /api/clientes/:id/acreditar — gana puntos por una compra. body {importe, motivo?}
router.post("/:id/acreditar", (req, res) => {
  const c = store.findById("clientes", req.params.id);
  if (!c) return res.status(404).json({ error: "Cliente no encontrado." });
  const importe = Number((req.body || {}).importe) || 0;
  if (!(importe > 0)) return res.status(400).json({ error: "Indica el importe de la compra (€)." });
  const r = puntos.reglas();
  const gana = puntos.puntosPorImporte(importe, r);
  const saldo = (c.puntos || 0) + gana;
  store.update("clientes", c.id, {
    puntos: saldo,
    total_gastado: Math.round(((c.total_gastado || 0) + importe) * 100) / 100,
    visitas: (c.visitas || 0) + 1,
    ultima_visita: new Date().toISOString(),
  });
  const mov = {
    id: store.nextId("pmov", "puntos_movimientos"),
    cliente_id: c.id, tipo: "acredita", puntos: gana, importe,
    motivo: String((req.body || {}).motivo || "compra").slice(0, 120),
    ts: new Date().toISOString(), usuario: (req.user && req.user.nombre) || "",
  };
  store.insert("puntos_movimientos", mov);
  res.json({ ok: true, ganados: gana, saldo, valor_descuento: puntos.valorEuros(saldo, r), movimiento: mov });
});

// POST /api/clientes/:id/canjear — canjea puntos por descuento. body {puntos} o {euros}
router.post("/:id/canjear", (req, res) => {
  const c = store.findById("clientes", req.params.id);
  if (!c) return res.status(404).json({ error: "Cliente no encontrado." });
  const r = puntos.reglas();
  const body = req.body || {};
  let pedidos = Number(body.puntos) || 0;
  if (!pedidos && body.euros) pedidos = puntos.puntosParaEuros(Number(body.euros) || 0, r);
  if (!(pedidos > 0)) return res.status(400).json({ error: "Indica cuántos puntos (o € de descuento) canjear." });
  const saldo = c.puntos || 0;
  if (pedidos > saldo) return res.status(400).json({ error: `Saldo insuficiente: tiene ${saldo} puntos.` });
  const canje = puntos.calcularCanje(saldo, pedidos, r);
  if (canje.puntos_usados <= 0) return res.status(400).json({ error: `Hacen falta al menos ${r.puntos_canje} puntos para 1 € de descuento.` });
  store.update("clientes", c.id, { puntos: canje.saldo_restante });
  const mov = {
    id: store.nextId("pmov", "puntos_movimientos"),
    cliente_id: c.id, tipo: "canjea", puntos: -canje.puntos_usados, euros: canje.euros_descuento,
    motivo: String(body.motivo || "descuento").slice(0, 120),
    ts: new Date().toISOString(), usuario: (req.user && req.user.nombre) || "",
  };
  store.insert("puntos_movimientos", mov);
  res.json({ ok: true, euros_descuento: canje.euros_descuento, puntos_usados: canje.puntos_usados, saldo: canje.saldo_restante, movimiento: mov });
});

module.exports = router;
