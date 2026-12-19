// FICHAS APPCC · siembra de alérgenos/conservación/vida útil de productos y
// subproductos, e impresión de esos datos en la etiqueta. Ejecutar:
//   node tests/appcc-fichas.unit.js
const assert = require("assert");
const { aplicar, FICHAS, ALERG_PROV, PENDIENTES_REVISION, FLAG, FLAG_CLASIF, FLAG_ALERG, FLAG_PEND, FLAG_TANDA2, FLAG_LIM4 } = require("../backend/seed-appcc-fichas");
const V5_NUEVAS = 2; // v5 crea 2 fichas nuevas: pollo especiado (elaboración) + chimichurri (terceros)
const V6_NUEVAS = 1; // v6 crea 1 ficha nueva: 4ª limonada (naranja·pomelo·albahaca)
const appcc = require("../backend/appcc-lotes");
const label = require("../backend/label-service");

let fallos = 0;
async function test(n, fn) { try { await fn(); console.log("  ✓ " + n); } catch (e) { fallos++; console.error("  ✗ " + n + "\n    " + (e && e.stack || e)); } }

function fakeStore(data) {
  return {
    readAll: (e) => data[e] || [],
    findById: (e, id) => (data[e] || []).find((r) => r.id === id) || null,
    insert: (e, r) => { (data[e] = data[e] || []).push(r); return r; },
    update: (e, id, patch) => { const r = (data[e] || []).find((x) => x.id === id); if (r) Object.assign(r, patch); return r; },
  };
}
const byRef = (data, ref) => (data.appcc_fichas || []).find((f) => f.id === ref);

(async () => {
  console.log("fichas APPCC · etiquetas de productos y subproductos");

  await test("siembra 73 fichas (56 productos + 6 recetas + 11 preparaciones) ya clasificadas y validadas", () => {
    assert.strictEqual(FICHAS.length, 73);
    const data = { config: [], appcc_fichas: [] };
    const r = aplicar(fakeStore(data));
    assert.strictEqual(r.ranAny, true);
    assert.strictEqual(r.creadas, 73, "crea las 73");
    assert.strictEqual(data.appcc_fichas.length, 73 + ALERG_PROV.length + V5_NUEVAS + V6_NUEVAS, "73 del v1 + provisionales v3 + nuevas v5 + limonada v6");
    assert.ok(data.config.some((c) => c.id === FLAG), "marca su flag");
    // Las 73 del v1 nacen con tipo (E/C), estación y validadas por la fundadora.
    const v1refs = new Set(FICHAS.map((f) => f.ref));
    const v1 = data.appcc_fichas.filter((f) => v1refs.has(f.id));
    assert.strictEqual(v1.length, 73);
    assert.ok(v1.every((f) => ["elaboracion", "condicional"].includes(f.tipo)), "todas con tipo E/C");
    assert.ok(v1.every((f) => ["cocina", "barra"].includes(f.estacion)), "todas con estación");
    // Todas validadas salvo las que v4 pone en revisión.
    const pendRefs = new Set(PENDIENTES_REVISION.map((p) => p.ref));
    assert.ok(v1.filter((f) => !pendRefs.has(f.id)).every((f) => f.estado_validacion === "aprobado"), "las no-revisadas quedan validadas");
    assert.strictEqual(r.pendientes, PENDIENTES_REVISION.length, "v4 baja a pendiente las de receta en revisión");
    assert.strictEqual(byRef(data, "prod-crunch-coleccion").estado_validacion, "pendiente", "Crunch Colección en revisión");
    assert.strictEqual(byRef(data, "prod-crunch-coleccion").validado_por, null, "sin validador mientras está en revisión");
    assert.strictEqual(byRef(data, "rec:rec-coc-salsa-m").tipo, "elaboracion");
    assert.strictEqual(byRef(data, "rec:rec-coc-salsa-m").estacion, "cocina");
    assert.strictEqual(byRef(data, "prod-agora-capuccino").tipo, "condicional");
    assert.strictEqual(byRef(data, "prod-agora-capuccino").estacion, "barra");
    // v3 · fichas provisionales de alérgenos, marcadas "pendiente" (NO aprobado): nada se vende en blanco.
    assert.strictEqual(r.provisionales, ALERG_PROV.length, "crea las provisionales");
    const dulceEq = byRef(data, "prod-agora-dulce-equilibrio");
    assert.deepStrictEqual(dulceEq.alergenos, ["gluten", "huevo", "lácteos", "frutos de cáscara"], "Dulce equilibrio hereda del Croissant pistacho");
    assert.deepStrictEqual(byRef(data, "prod-agora-jamon-braseado-y-queso-edam").alergenos, ["lácteos"], "Jamón+Edam: lácteos por el Edam");
    const colageno = byRef(data, "prod-fit-matcha-colageno");
    assert.strictEqual(colageno.estado_validacion, "pendiente", "la lata de colágeno queda pendiente");
    assert.match(colageno.notas || "", /colágeno|pescado/i, "nota: falta origen del colágeno");
    // v5 · tanda 2: Dulce equilibrio queda validado (= Croissant Pistacho); latas como venta;
    // pollo como elaboración y chimichurri como terceros (clasificación del plan).
    assert.strictEqual(dulceEq.estado_validacion, "aprobado", "Dulce equilibrio validado tras consolidar con Croissant Pistacho");
    assert.strictEqual(byRef(data, "prod-fit-matcha-colageno").tipo, "venta", "lata = venta envasada (V)");
    assert.strictEqual(byRef(data, "prod-fit-ice-latte").tipo, "venta");
    const pollo = byRef(data, "mat:mat-coc-pollo");
    assert.ok(pollo && pollo.tipo === "elaboracion" && pollo.estado_validacion === "pendiente", "pollo especiado = elaboración, pendiente de vida útil");
    const chimi = byRef(data, "mat:mat-coc-chimichurri");
    assert.ok(chimi && chimi.tipo === "terceros", "chimichurri = de terceros (comprado)");
    assert.deepStrictEqual(chimi.alergenos, ["sulfitos"], "chimichurri: sulfitos");
    // v6 · 4ª limonada dada de alta: ficha como las otras limonadas.
    const lim4 = byRef(data, "prod-agora-limonada-naranja-albahaca");
    assert.ok(lim4 && lim4.tipo === "elaboracion" && lim4.vida_util_dias === 15 && lim4.estado_validacion === "aprobado", "4ª limonada: elaboración, 15 d, validada");
  });

  await test("es idempotente por flags (segunda pasada no crea ni clasifica nada)", () => {
    const data = { config: [{ id: FLAG }, { id: FLAG_CLASIF }, { id: FLAG_ALERG }, { id: FLAG_PEND }, { id: FLAG_TANDA2 }, { id: FLAG_LIM4 }], appcc_fichas: [] };
    const r = aplicar(fakeStore(data));
    assert.strictEqual(r.ranAny, false);
    assert.strictEqual(data.appcc_fichas.length, 0);
  });

  await test("v2 clasifica fichas creadas por una v1 antigua (sin tipo) sin tocar lo demás", () => {
    // Simula una BD donde la v1 anterior ya creó la ficha SIN tipo/estación.
    const data = { config: [{ id: FLAG }], appcc_fichas: [
      { id: "rec:rec-coc-salsa-m", vida_util_dias: 5, alergenos: ["lácteos"], conservacion: "Refrigerado", actualizado_por: "siembra inicial" },
    ] };
    const r = aplicar(fakeStore(data));
    assert.strictEqual(r.ranAny, true);
    assert.strictEqual(r.creadas, 0, "la v1 no recrea (su flag ya está)");
    assert.ok(r.clasificadas >= 1, "la v2 clasifica la que no tenía tipo");
    const salsa = byRef(data, "rec:rec-coc-salsa-m");
    assert.strictEqual(salsa.tipo, "elaboracion", "backfill de tipo");
    assert.strictEqual(salsa.estacion, "cocina", "backfill de estación");
    assert.strictEqual(salsa.vida_util_dias, 5, "no toca la vida existente");
    assert.deepStrictEqual(salsa.alergenos, ["lácteos"], "no toca los alérgenos existentes");
    assert.ok(data.config.some((c) => c.id === FLAG_CLASIF), "marca el flag de clasificación");
    // Segunda pasada: ya no reclasifica (flag consumido).
    const r2 = aplicar(fakeStore(data));
    assert.strictEqual(r2.ranAny, false);
  });

  await test("CREATE-IF-MISSING: nunca pisa una ficha ya editada a mano", () => {
    // Una ficha ya existe con vida distinta; la siembra NO debe tocarla.
    const data = { config: [], appcc_fichas: [{ id: "rec:rec-coc-salsa-m", vida_util_dias: 9, alergenos: [], actualizado_por: "Moni" }] };
    aplicar(fakeStore(data));
    const salsa = byRef(data, "rec:rec-coc-salsa-m");
    assert.strictEqual(salsa.vida_util_dias, 9, "respeta la vida editada a mano");
    assert.strictEqual(salsa.actualizado_por, "Moni", "no la sobrescribe la siembra");
    assert.strictEqual(data.appcc_fichas.length, 73 + ALERG_PROV.length + V5_NUEVAS + V6_NUEVAS, "las otras 72 + provisionales + nuevas v5/v6");
  });

  await test("alérgenos derivados del escandallo (casos confirmados)", () => {
    const data = { config: [], appcc_fichas: [] };
    aplicar(fakeStore(data));
    assert.deepStrictEqual(byRef(data, "prod-crunch-equilibrio").alergenos, ["gluten", "soja", "lácteos", "sulfitos"], "Crunch Equilibrio: pollo (soja/gluten) + queso (lácteos) + chimichurri (sulfitos)");
    assert.deepStrictEqual(byRef(data, "rec:rec-coc-salsa-m").alergenos, ["lácteos"], "Salsa M: lácteos");
    assert.deepStrictEqual(byRef(data, "rec:rec-coc-mayo-trufa").alergenos, ["huevo"], "mayo trufa: huevo");
    assert.deepStrictEqual(byRef(data, "etc-dukkah").alergenos, ["frutos de cáscara", "sésamo"]);
    assert.deepStrictEqual(byRef(data, "prod-agora-capuccino").alergenos, ["lácteos"]);
    // Café solo e infusiones: sin alérgenos.
    assert.deepStrictEqual(byRef(data, "prod-agora-americano").alergenos, []);
  });

  await test("vida útil: limonadas 15 d, recetas de su receta, preparaciones validadas; café null", () => {
    const data = { config: [], appcc_fichas: [] };
    aplicar(fakeStore(data));
    assert.strictEqual(byRef(data, "prod-agora-limonada-origen").vida_util_dias, 15);
    assert.strictEqual(byRef(data, "rec:rec-coc-salsa-m").vida_util_dias, 5);
    assert.strictEqual(byRef(data, "rec:rec-004").vida_util_dias, 3, "cold brew 3 d");
    assert.strictEqual(byRef(data, "etc-dukkah").vida_util_dias, 30);
    assert.strictEqual(byRef(data, "etc-super-juice-de-lima").vida_util_dias, 5);
    assert.strictEqual(byRef(data, "prod-agora-capuccino").vida_util_dias, null, "café al momento: sin caducidad");
    // Conservación coherente con la vida.
    assert.match(byRef(data, "prod-agora-limonada-origen").conservacion, /refrigerado/i);
    assert.strictEqual(byRef(data, "prod-agora-capuccino").conservacion, "");
  });

  await test("nada queda sin resolver (ningún alérgeno DESCONOCIDO)", () => {
    const data = { config: [], appcc_fichas: [] };
    aplicar(fakeStore(data));
    const malos = data.appcc_fichas.filter((f) => (f.alergenos || []).some((a) => String(a).startsWith("DESCONOCIDO")));
    assert.strictEqual(malos.length, 0);
  });

  // ── Impresión: el lote interno lleva alérgenos/conservación al espec y a la etiqueta ──
  await test("especsImpresion traslada alérgenos y conservación al espec de impresión", () => {
    const lote = { id: "LI-1", producto: "Salsa M", cantidad: "2 kg", fecha_manipulacion: new Date().toISOString(),
      usuario: "Lara", num_etiquetas: 1, fecha_limite_interna: new Date().toISOString(),
      alergenos: ["lácteos"], conservacion: "Refrigerado 0–4 °C", tipo_fecha_original: "caducidad" };
    const especs = appcc.especsImpresion(lote, 1);
    assert.strictEqual(especs.length, 1);
    assert.deepStrictEqual(especs[0].al, ["lácteos"]);
    assert.strictEqual(especs[0].cons, "Refrigerado 0–4 °C");
  });

  await test("la etiqueta impresa AHORA muestra alérgenos y conservación (antes no)", async () => {
    const req = { protocol: "http", headers: { host: "localhost:4001" }, get: () => "localhost:4001" };
    const especs = [{ n: "Crunch Equilibrio", c: "1 ud", p: new Date().toISOString(), r: "Lara",
      al: ["gluten", "soja", "lácteos", "sulfitos"], cons: "Refrigerado 0–4 °C", cad: new Date().toISOString(), venceLabel: "consumir antes" }];
    const html = await label.renderEtiquetasLoteHTML(req, especs);
    assert.ok(html.includes("alérgenos"), "imprime la etiqueta de alérgenos");
    assert.ok(html.includes("gluten, soja, lácteos, sulfitos"), "lista los alérgenos");
    assert.ok(html.includes("Conservar: Refrigerado 0–4 °C"), "imprime la conservación");
  });

  console.log(fallos ? `\n✗ ${fallos} fallo(s)` : "\nfichas APPCC: OK");
  process.exit(fallos ? 1 : 0);
})();
