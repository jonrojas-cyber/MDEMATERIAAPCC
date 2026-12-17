// FICHAS APPCC · siembra de alérgenos/conservación/vida útil de productos y
// subproductos, e impresión de esos datos en la etiqueta. Ejecutar:
//   node tests/appcc-fichas.unit.js
const assert = require("assert");
const { aplicar, FICHAS, FLAG } = require("../backend/seed-appcc-fichas");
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

  await test("siembra 73 fichas (56 productos + 6 recetas + 11 preparaciones)", () => {
    assert.strictEqual(FICHAS.length, 73);
    const data = { config: [], appcc_fichas: [] };
    const r = aplicar(fakeStore(data));
    assert.strictEqual(r.ranAny, true);
    assert.strictEqual(r.n, 73, "crea las 73");
    assert.strictEqual(data.appcc_fichas.length, 73);
    assert.ok(data.config.some((c) => c.id === FLAG), "marca su flag");
  });

  await test("es idempotente por flag (segunda pasada no crea nada)", () => {
    const data = { config: [{ id: FLAG }], appcc_fichas: [] };
    const r = aplicar(fakeStore(data));
    assert.strictEqual(r.ranAny, false);
    assert.strictEqual(data.appcc_fichas.length, 0);
  });

  await test("CREATE-IF-MISSING: nunca pisa una ficha ya editada a mano", () => {
    // Una ficha ya existe con vida distinta; la siembra NO debe tocarla.
    const data = { config: [], appcc_fichas: [{ id: "rec:rec-coc-salsa-m", vida_util_dias: 9, alergenos: [], actualizado_por: "Moni" }] };
    aplicar(fakeStore(data));
    const salsa = byRef(data, "rec:rec-coc-salsa-m");
    assert.strictEqual(salsa.vida_util_dias, 9, "respeta la vida editada a mano");
    assert.strictEqual(salsa.actualizado_por, "Moni", "no la sobrescribe la siembra");
    assert.strictEqual(data.appcc_fichas.length, 73, "crea las otras 72");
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
