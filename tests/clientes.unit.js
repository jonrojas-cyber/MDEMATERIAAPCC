// CLIENTES · CRM + fidelización: motor de puntos (regla única) y rutas (alta con
// código para QR, acreditar/canjear, saldo, analítica SOLO dirección).
// Ejecutar: node tests/clientes.unit.js
const assert = require("assert");
const store = require("../backend/data-store");
const puntos = require("../backend/puntos");
const router = require("../backend/routes/clientes");

let fallos = 0;
function test(n, fn) { try { fn(); console.log("  ✓ " + n); } catch (e) { fallos++; console.error("  ✗ " + n + "\n    " + e.message); } }
function handler(method, path) {
  const layer = router.stack.find((l) => l.route && l.route.path === path && l.route.methods[method]);
  assert.ok(layer, `ruta ${method} ${path} no encontrada`);
  const st = layer.route.stack; return st[st.length - 1].handle;
}
function fakeRes() { return { _status: 200, _json: null, status(c) { this._status = c; return this; }, json(x) { this._json = x; return this; } }; }
function reqAs(rol, o) { o = o || {}; return { user: { rol, nombre: rol === "admin" ? "Moni" : "Dani" }, body: o.body || {}, params: o.params || {}, query: o.query || {} }; }
function resetClientes() { store.writeAll("clientes", []); store.writeAll("puntos_movimientos", []); store.writeAll("config", []); }

console.log("clientes · CRM + fidelización");

// ── Motor de puntos (fuente única de la regla) ───────────────────────────────
test("regla por defecto: 1 punto por € y 100 puntos = 1 €", () => {
  const r = puntos.reglas([]);
  assert.strictEqual(r.puntos_por_euro, 1);
  assert.strictEqual(r.puntos_canje, 100);
  assert.strictEqual(puntos.puntosPorImporte(12.60, r), 12, "12,60 € → 12 puntos (a la baja)");
  assert.strictEqual(puntos.valorEuros(250, r), 2.50, "250 puntos = 2,50 €");
  assert.strictEqual(puntos.puntosParaEuros(3, r), 300, "3 € → 300 puntos");
});

test("regla configurable (config manda): 2 pts/€ y 50 pts = 1 €", () => {
  const cfg = [{ id: "puntos_por_euro", valor: 2 }, { id: "puntos_canje", valor: 50 }];
  const r = puntos.reglas(cfg);
  assert.strictEqual(puntos.puntosPorImporte(10, r), 20);
  assert.strictEqual(puntos.valorEuros(100, r), 2);
});

test("canje: solo múltiplos completos; el resto se conserva; nunca más que el saldo", () => {
  const r = puntos.reglas([]);
  const c = puntos.calcularCanje(250, 150, r); // pide 150, canje de 100 en 100
  assert.strictEqual(c.puntos_usados, 100, "solo 100 (múltiplo), no 150");
  assert.strictEqual(c.euros_descuento, 1);
  assert.strictEqual(c.saldo_restante, 150);
  const c2 = puntos.calcularCanje(80, 500, r); // pide más que el saldo y no llega a 100
  assert.strictEqual(c2.puntos_usados, 0, "80 puntos no llegan a 100 → 0");
  assert.strictEqual(c2.saldo_restante, 80, "no se pierde nada");
});

// ── Rutas ───────────────────────────────────────────────────────────────────
test("alta de cliente: genera código único de 8 caracteres y saldo 0", () => {
  resetClientes();
  const res = fakeRes();
  handler("post", "/")(reqAs("equipo", { body: { nombre: "Ana", nacionalidad: "Italia", cumpleanos: "1990-05-12", gustos: ["matcha"], consentimiento: { datos: true, marketing: true } } }), res, () => {});
  assert.strictEqual(res._status, 201);
  assert.strictEqual(res._json.nombre, "Ana");
  assert.match(res._json.codigo, /^[A-Z2-9]{8}$/, "código de 8 caracteres sin ambigüedad");
  assert.strictEqual(res._json.puntos, 0);
  assert.strictEqual(res._json.consentimiento.datos, true);
  assert.ok(res._json.consentimiento.fecha, "sella la fecha de consentimiento");
});

test("alta sin nombre → 400", () => {
  resetClientes();
  const res = fakeRes();
  handler("post", "/")(reqAs("equipo", { body: {} }), res, () => {});
  assert.strictEqual(res._status, 400);
});

test("acreditar puntos por compra: saldo, gasto y visitas + movimiento", () => {
  resetClientes();
  const r1 = fakeRes();
  handler("post", "/")(reqAs("equipo", { body: { nombre: "Luis" } }), r1, () => {});
  const id = r1._json.id;
  const res = fakeRes();
  handler("post", "/:id/acreditar")(reqAs("equipo", { params: { id }, body: { importe: 8.50 } }), res, () => {});
  assert.strictEqual(res._json.ganados, 8, "8,50 € → 8 puntos");
  assert.strictEqual(res._json.saldo, 8);
  const c = store.findById("clientes", id);
  assert.strictEqual(c.puntos, 8);
  assert.strictEqual(c.total_gastado, 8.5);
  assert.strictEqual(c.visitas, 1);
  assert.strictEqual((store.readAll("puntos_movimientos") || []).length, 1);
});

test("canjear: valida saldo insuficiente y descuenta correctamente", () => {
  resetClientes();
  const r1 = fakeRes();
  handler("post", "/")(reqAs("equipo", { body: { nombre: "Eva" } }), r1, () => {});
  const id = r1._json.id;
  handler("post", "/:id/acreditar")(reqAs("equipo", { params: { id }, body: { importe: 250 } }), fakeRes(), () => {}); // 250 puntos
  const rBad = fakeRes();
  handler("post", "/:id/canjear")(reqAs("equipo", { params: { id }, body: { puntos: 500 } }), rBad, () => {});
  assert.strictEqual(rBad._status, 400, "500 > 250 → 400");
  const rOk = fakeRes();
  handler("post", "/:id/canjear")(reqAs("equipo", { params: { id }, body: { euros: 2 } }), rOk, () => {});
  assert.strictEqual(rOk._json.euros_descuento, 2);
  assert.strictEqual(rOk._json.puntos_usados, 200);
  assert.strictEqual(rOk._json.saldo, 50, "quedan 50 puntos");
});

test("identificar por código (QR) devuelve el cliente y su valor de descuento", () => {
  resetClientes();
  const r1 = fakeRes();
  handler("post", "/")(reqAs("equipo", { body: { nombre: "Nora" } }), r1, () => {});
  const cod = r1._json.codigo, id = r1._json.id;
  handler("post", "/:id/acreditar")(reqAs("equipo", { params: { id }, body: { importe: 300 } }), fakeRes(), () => {});
  const res = fakeRes();
  handler("get", "/codigo/:codigo")(reqAs("equipo", { params: { codigo: cod.toLowerCase() } }), res, () => {});
  assert.strictEqual(res._json.nombre, "Nora");
  assert.strictEqual(res._json.valor_descuento, 3, "300 puntos = 3 €");
});

test("analítica es SOLO dirección (el equipo recibe 403)", () => {
  resetClientes();
  handler("post", "/")(reqAs("equipo", { body: { nombre: "A", nacionalidad: "España" } }), fakeRes(), () => {});
  const resEq = fakeRes();
  handler("get", "/analitica")(reqAs("equipo", {}), resEq, () => {});
  assert.strictEqual(resEq._status, 403);
  const resAd = fakeRes();
  handler("get", "/analitica")(reqAs("admin", {}), resAd, () => {});
  assert.strictEqual(resAd._status, 200);
  assert.ok(Array.isArray(resAd._json.por_nacionalidad), "trae el agregado por nacionalidad");
});

if (fallos) { console.error(`\n${fallos} prueba(s) fallida(s) en clientes`); process.exit(1); }
console.log("clientes: OK");
