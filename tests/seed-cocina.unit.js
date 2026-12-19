// Siembra de la carta de cocina (Crunch, Tostas, Croissants + elaboraciones
// Salsa M y Mayonesa de trufa). Usa un store falso: no toca ficheros.
// Ejecutar: node tests/seed-cocina.unit.js
const assert = require("assert");
const { aplicar, MATERIAS, RECETAS, PRODUCTOS, FLAGS } = require("../backend/seed-cocina");

let fallos = 0;
function test(n, fn) { try { fn(); console.log("  ✓ " + n); } catch (e) { fallos++; console.error("  ✗ " + n + "\n    " + e.message); } }

function fakeStore(data) {
  return {
    readAll: (e) => data[e] || [],
    findById: (e, id) => (data[e] || []).find((r) => r.id === id) || null,
    insert: (e, r) => { (data[e] = data[e] || []).push(r); return r; },
    update: (e, id, patch) => { const r = (data[e] || []).find((x) => x.id === id); if (r) Object.assign(r, patch); return r; },
    _data: data,
  };
}

console.log("seed de la carta de cocina");

test("siembra 8 productos, 2 elaboraciones y sus materias (create-if-missing)", () => {
  const data = { materias: [], recetas: [], productos: [], config: [] };
  const st = fakeStore(data);
  const { ranAny, insertados } = aplicar(st);
  assert.ok(ranAny);
  assert.ok(data.productos.length >= 8, "al menos los 8 productos base (+ splits)");
  assert.strictEqual(data.recetas.length, 2, "2 elaboraciones");
  assert.ok(data.materias.length >= MATERIAS.length, "todas las materias base (+ las de lotes de corrección)");
  assert.ok(MATERIAS.every((m) => data.materias.some((x) => x.id === m.id)), "cada materia base sembrada");
  assert.ok(insertados >= 8 + 2 + MATERIAS.length);
  // El lote v2 aplica los PVP reales de la carta.
  const co = data.productos.find((p) => p.id === "prod-crunch-origen");
  assert.strictEqual(co.precio_venta, 4.80, "PVP Crunch Origen 4,80 €");
  assert.strictEqual(co.pendiente_pvp, false);
  const tc = data.productos.find((p) => p.id === "prod-tosta-coleccion");
  assert.strictEqual(tc.precio_venta, 4.00, "PVP Tosta Colección 4,00 €");
  // v3: todo pan de centeno a 0,40 €/ud; los productos apuntan a esa materia.
  const pan = data.materias.find((m) => m.id === "mat-coc-pan-centeno");
  assert.strictEqual(pan.coste_medio, 0.40, "pan de centeno 0,40 €/ud");
  assert.ok(co.ingredientes.some((i) => i.materia_id === "mat-coc-pan-centeno" && i.cantidad === 1), "Crunch usa 1 ud de centeno");
  const to = data.productos.find((p) => p.id === "prod-tosta-origen");
  assert.ok(to.ingredientes.some((i) => i.materia_id === "mat-coc-pan-centeno" && i.cantidad === 0.5), "Tosta usa 0,5 ud de centeno");
  // Costes de factura aplicados.
  assert.strictEqual(data.materias.find((m) => m.id === "mat-coc-edam").coste_medio, 0.0075, "edam 7,50 €/kg");
  assert.strictEqual(data.materias.find((m) => m.id === "mat-coc-yogur").coste_medio, 0.00307, "yogur");
  // Corrección: Crunch Equilibrio lleva POLLO (no payoyo).
  const eq = data.productos.find((p) => p.id === "prod-crunch-equilibrio");
  assert.ok(eq.ingredientes.some((i) => i.materia_id === "mat-coc-pollo" && i.cantidad === 80), "Equilibrio: pollo 80 g");
  assert.ok(!eq.ingredientes.some((i) => i.materia_id === "mat-coc-payoyo"), "Equilibrio ya no lleva payoyo");
});

test("es idempotente: segunda pasada no duplica", () => {
  const data = { materias: [], recetas: [], productos: [], config: [] };
  const st = fakeStore(data);
  aplicar(st);
  const antes = data.productos.length + data.materias.length + data.recetas.length;
  const r2 = aplicar(st); // el flag ya está → no hace nada
  assert.strictEqual(r2.ranAny, false);
  assert.strictEqual(data.productos.length + data.materias.length + data.recetas.length, antes);
});

test("matcha latte único: archiva prod-005 (propio) y conserva el de Ágora con su escandallo", () => {
  // Los dos gemelos vienen de otros seeds; aquí los pre-sembramos para probar el lote.
  const data = { materias: [], recetas: [], productos: [
    { id: "prod-005", nombre: "Matcha Latte", activo: true, ingredientes: [{ materia_id: "mat-matcha", cantidad: 2.5 }, { materia_id: "mat-leche-fresca", cantidad: 180 }] },
    { id: "prod-agora-matcha-latte", nombre: "Matcha latte", activo: true, ingredientes: [] },
  ], config: [] };
  const st = fakeStore(data);
  aplicar(st);
  const propio = data.productos.find((p) => p.id === "prod-005");
  const agora = data.productos.find((p) => p.id === "prod-agora-matcha-latte");
  assert.strictEqual(propio.activo, false, "el de Control M queda archivado");
  assert.notStrictEqual(agora.activo, false, "el de Ágora sigue activo");
  assert.ok(agora.ingredientes.some((i) => i.materia_id === "mat-matcha" && i.cantidad === 2.5), "al de Ágora se le asegura el escandallo (matcha)");
  assert.ok(agora.ingredientes.some((i) => i.materia_id === "mat-leche-fresca" && i.cantidad === 180), "y la leche");
});

test("tanda 2: archiva Croissant·Pistacho (= Dulce equilibrio) y las materias viejas duplicadas", () => {
  const data = { materias: [{ id: "mat-001", nombre: "Aguacate" }, { id: "mat-005", nombre: "Tomate" }], recetas: [], productos: [], config: [] };
  const st = fakeStore(data);
  aplicar(st);
  assert.strictEqual(data.productos.find((p) => p.id === "prod-croissant-pistacho").activo, false, "Croissant·Pistacho archivado (duplicado de Dulce equilibrio)");
  assert.strictEqual(data.materias.find((m) => m.id === "mat-001").archivado, true, "materia vieja archivada");
  assert.strictEqual(data.materias.find((m) => m.id === "mat-005").archivado, true, "materia vieja archivada");
});

test("tanda 3: alta la 4ª limonada, unifica el jamón braseado y archiva el duplicado", () => {
  const data = { materias: [], recetas: [], productos: [], config: [] };
  const st = fakeStore(data);
  aplicar(st);
  const lim4 = data.productos.find((p) => p.id === "prod-agora-limonada-naranja-albahaca");
  assert.ok(lim4 && lim4.activo === true && lim4.precio_venta === 3.00, "4ª limonada dada de alta a 3,00 €");
  const co = data.productos.find((p) => p.id === "prod-crunch-origen");
  assert.ok(co.ingredientes.some((i) => i.materia_id === "mat-coc-jamon-braseado" && i.cantidad === 65), "Crunch Origen reapuntado al maestro único de jamón");
  assert.ok(!co.ingredientes.some((i) => i.materia_id === "mat-coc-jamon"), "ya no usa la materia duplicada");
  assert.strictEqual(data.materias.find((m) => m.id === "mat-coc-jamon").archivado, true, "jamón duplicado archivado");
});

test("no respawnea lo borrado: si el flag existe, no re-inserta", () => {
  const data = { materias: [], recetas: [], productos: [], config: FLAGS.map((f) => ({ id: f, hecho: true })) };
  const st = fakeStore(data);
  const { ranAny } = aplicar(st);
  assert.strictEqual(ranAny, false);
  assert.strictEqual(data.productos.length, 0);
});

test("integridad del escandallo: toda materia referenciada existe", () => {
  const ids = new Set(MATERIAS.map((m) => m.id));
  const refs = [];
  PRODUCTOS.forEach((p) => p.ingredientes.forEach((i) => refs.push(i.materia_id)));
  RECETAS.forEach((r) => r.ingredientes.forEach((i) => refs.push(i.materia_id)));
  const huerfanas = refs.filter((id) => !ids.has(id));
  assert.deepStrictEqual(huerfanas, [], "no debe haber materias huérfanas: " + huerfanas.join(", "));
});

test("Salsa M produce su materia y suma 2216 g; Mayo trufa 550 g (10% trufa)", () => {
  const salsa = RECETAS.find((r) => r.id === "rec-coc-salsa-m");
  assert.strictEqual(salsa.produce_materia_id, "mat-coc-salsa-m");
  const suma = salsa.ingredientes.reduce((s, i) => s + i.cantidad, 0);
  assert.strictEqual(Math.round(suma * 10) / 10, 2217);
  const mayo = RECETAS.find((r) => r.id === "rec-coc-mayo-trufa");
  assert.strictEqual(mayo.produce_materia_id, "mat-coc-mayo-trufa");
  assert.strictEqual(mayo.ingredientes.reduce((s, i) => s + i.cantidad, 0), 550);
});

test("gramajes reales, no estimados; PVP pendiente", () => {
  assert.ok(PRODUCTOS.every((p) => p.cantidades_estimadas === false));
  assert.ok(PRODUCTOS.every((p) => p.pendiente_pvp === true));
  const crunchOrigen = PRODUCTOS.find((p) => p.id === "prod-crunch-origen");
  assert.strictEqual(crunchOrigen.ingredientes.find((i) => i.materia_id === "mat-coc-jamon").cantidad, 65);
});

test("costing calcula el escandallo (coste 0 mientras las materias están pendientes)", () => {
  const costing = require("../backend/costing");
  const idx = {}; MATERIAS.forEach((m) => (idx[m.id] = m));
  const p = PRODUCTOS.find((x) => x.id === "prod-crunch-origen");
  const coste = costing.costeEscandallo(p.ingredientes, idx);
  assert.strictEqual(coste, 0, "coste 0 hasta que entren las facturas");
});

test("Crunch Colección cambia mortadela por cabeza de lomo (40 g, 11 €/kg)", () => {
  const data = { materias: [], recetas: [], productos: [], config: [] };
  aplicar(fakeStore(data));
  const lomo = data.materias.find((m) => m.id === "mat-coc-cabeza-lomo");
  assert.ok(lomo, "crea la materia cabeza de lomo");
  assert.strictEqual(lomo.coste_medio, 0.011, "11 €/kg = 0,011 €/g");
  const cc = data.productos.find((p) => p.id === "prod-crunch-coleccion");
  const lineaLomo = cc.ingredientes.find((i) => i.materia_id === "mat-coc-cabeza-lomo");
  assert.ok(lineaLomo && lineaLomo.cantidad === 40, "el escandallo lleva 40 g de cabeza de lomo");
  assert.ok(!cc.ingredientes.some((i) => i.materia_id === "mat-coc-mortadela"), "ya no lleva mortadela");
});

test("Chai latte se crea como producto nuevo (PVP 3,50, sin escandallo aún)", () => {
  const data = { materias: [], recetas: [], productos: [], config: [] };
  aplicar(fakeStore(data));
  const chai = data.productos.find((p) => p.id === "prod-chai-latte");
  assert.ok(chai, "crea el Chai latte");
  assert.strictEqual(chai.precio_venta, 3.50);
  assert.strictEqual(chai.agora_ref, "Chai latte");   // el conector enlaza por agora_ref
  assert.strictEqual(chai.activo, true);
  assert.deepStrictEqual(chai.ingredientes, []);       // escandallo pendiente
  assert.strictEqual(chai.pendiente_coste, true);
});

if (fallos) { console.error(`\n${fallos} prueba(s) fallida(s)`); process.exit(1); }
console.log("seed de la carta de cocina: OK");
