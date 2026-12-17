// SIEMBRA · Fichas APPCC de productos y subproductos (alérgenos, conservación y
// vida útil). Idempotente por flag y CREATE-IF-MISSING: nunca pisa una ficha ya
// editada a mano. Los alérgenos se DERIVARON de los escandallos reales y los
// confirmó la fundadora; la vida útil viene de la receta o fue validada por ella
// (limonadas 15 d, super juices/aguas 5 d, óleo 14 d, cordial 21 d, dukkah 30 d).
// Los productos que se sirven al momento (cafés, matcha latte, sándwiches, tostas…)
// llevan alérgenos pero vida_util_dias null (sin caducidad).
//
// ref = clave estable del catálogo: id del producto, "rec:"+id de receta, o el slug
// "etc-" de la preparación interna (igual que construirCatalogo en etiquetas.js).

const store = require("./data-store");

const FLAG = "appcc_fichas_v1";

const FICHAS = [
  {"ref":"prod-005","nombre":"Matcha Latte","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-006","nombre":"Cold brew nitro","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-cafe-esp-bra","nombre":"Espresso · Brasil","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-cafe-esp-eti","nombre":"Espresso · Etiopía","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-cafe-leche-bra","nombre":"Con leche · Brasil","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-cafe-vegetal-bra","nombre":"Con leche vegetal · Brasil","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten"]},
  {"ref":"prod-cafe-coldbrew","nombre":"Cold brew coco","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-cafe-leche-eti","nombre":"Con leche · Etiopía","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-cafe-coco-bra","nombre":"Con leche coco · Brasil","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-cafe-avena-bra","nombre":"Con leche avena · Brasil","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten"]},
  {"ref":"prod-cafe-coco-eti","nombre":"Con leche coco · Etiopía","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-cafe-avena-eti","nombre":"Con leche avena · Etiopía","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten"]},
  {"ref":"prod-rep-croissant","nombre":"Croissant de mantequilla","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","huevo","lácteos"]},
  {"ref":"prod-rep-cookie","nombre":"Cookie de pistacho, lima y cardamomo","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","huevo","lácteos","frutos de cáscara"]},
  {"ref":"prod-agora-espresso","nombre":"Espresso","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-lungo","nombre":"Lungo","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-americano","nombre":"Americano","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-cortado","nombre":"Cortado","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-flatwhite","nombre":"Flatwhite","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-capuccino","nombre":"Capuccino","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-latte","nombre":"Latte","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-iced-latte","nombre":"Iced Latte","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-coldbrew","nombre":"Coldbrew","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-leche-de-avena","nombre":"Leche de avena","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten"]},
  {"ref":"prod-agora-leche-de-coco","nombre":"Leche de coco","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-leche-fresca","nombre":"Leche fresca","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-iced-matcha-origen","nombre":"Iced matcha origen","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-etiopia","nombre":"Etiopía","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-brasil","nombre":"Brasil","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-limonada-origen","nombre":"Limonada origen","vida_util_dias":15,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"prod-agora-limonada-equilibrio","nombre":"Limonada equilibrio","vida_util_dias":15,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"prod-agora-limonada-coleccion","nombre":"Limonada colección","vida_util_dias":15,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"prod-agora-zumo-materia","nombre":"Zumo materia","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-earl-grey","nombre":"Earl grey","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-manzanilla","nombre":"Manzanilla","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-te-verde","nombre":"Té verde","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-menta","nombre":"Menta","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-leche-sin-lactosa","nombre":"Leche sin lactosa","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-iced-matcha-equilibrio","nombre":"Iced matcha equilibrio","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-iced-matcha-coleccion","nombre":"Iced matcha colección","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-sirope-de-chai","nombre":"Sirope de chai","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-sirope-de-caramelo-salado","nombre":"Sirope de caramelo salado","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-agua","nombre":"Agua","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-ices-americano","nombre":"Ices americano","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-mexico-descafeinado","nombre":"MÉXICO DESCAFEINADO","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-matcha-latte","nombre":"Matcha latte","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-crunch-origen","nombre":"Crunch · Origen","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","lácteos"]},
  {"ref":"prod-crunch-equilibrio","nombre":"Crunch · Equilibrio","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","soja","lácteos","sulfitos"]},
  {"ref":"prod-crunch-coleccion","nombre":"Crunch · Colección","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","huevo","lácteos"]},
  {"ref":"prod-tosta-origen","nombre":"Tosta · Origen","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten"]},
  {"ref":"prod-tosta-equilibrio","nombre":"Tosta · Equilibrio","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","lácteos","sésamo"]},
  {"ref":"prod-tosta-coleccion","nombre":"Tosta · Colección","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","lácteos","sésamo"]},
  {"ref":"prod-croissant-pistacho","nombre":"Croissant · Pistacho","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","huevo","lácteos","frutos de cáscara"]},
  {"ref":"prod-croissant-jyq","nombre":"Croissant · Jamón y queso","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","huevo","lácteos"]},
  {"ref":"prod-croissant-dulce-leche","nombre":"Croissant · Dulce de leche","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","huevo","lácteos"]},
  {"ref":"prod-chai-latte","nombre":"Chai latte","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"rec:rec-001","nombre":"Aguacate M","vida_util_dias":1,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"rec:rec-002","nombre":"Tomate trabajado M","vida_util_dias":1,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"rec:rec-003","nombre":"Matcha base","vida_util_dias":1,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"rec:rec-004","nombre":"Cold brew","vida_util_dias":3,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"rec:rec-coc-salsa-m","nombre":"Salsa M","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":["lácteos"]},
  {"ref":"rec:rec-coc-mayo-trufa","nombre":"Mayonesa de trufa","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":["huevo"]},
  {"ref":"etc-super-juice-de-lima","nombre":"Super juice de lima","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-super-juice-de-pomelo","nombre":"Super juice de pomelo","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-agua-de-lima-kaffir-concentrado","nombre":"Agua de lima kaffir (concentrado)","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-agua-de-romero-concentrado","nombre":"Agua de romero (concentrado)","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-agua-de-lapsang-souchong","nombre":"Agua de lapsang souchong","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-agua-de-hierbabuena","nombre":"Agua de hierbabuena","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-agua-de-te-verde","nombre":"Agua de té verde","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-maracuya-boiron-a-punto","nombre":"Maracuyá Boiron (a punto)","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-oleo-saccharum","nombre":"Óleo saccharum","vida_util_dias":14,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-cordial","nombre":"Cordial","vida_util_dias":21,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-dukkah","nombre":"Dukkah","vida_util_dias":30,"conservacion":"Ambiente, seco y hermético","tipo_fecha":"consumo_preferente","alergenos":["frutos de cáscara","sésamo"]}
];

function aplicar(st) {
  const cfg = st.readAll("config") || [];
  if (cfg.some((c) => c && c.id === FLAG)) return { ranAny: false, n: 0 };
  const ahora = new Date().toISOString();
  let n = 0;
  FICHAS.forEach((f) => {
    if (st.findById("appcc_fichas", f.ref)) return; // no pisar una ficha existente
    st.insert("appcc_fichas", {
      id: f.ref,
      vida_util_dias: f.vida_util_dias,
      conservacion: f.conservacion || "",
      tipo_fecha: f.tipo_fecha || "",
      alergenos: Array.isArray(f.alergenos) ? f.alergenos : [],
      nombre_visto: f.nombre,
      actualizado_en: ahora,
      actualizado_por: "siembra inicial",
    });
    n++;
  });
  st.insert("config", { id: FLAG, hecho: true, fecha: ahora });
  return { ranAny: true, n };
}

async function seedAppccFichas() {
  try {
    const r = aplicar(store);
    if (r.ranAny) { await store.flush(); console.log(`Seed fichas APPCC · ${r.n} fichas (alérgenos/conservación/vida útil, sin inventar).`); }
  } catch (e) { console.error("No se pudieron sembrar las fichas APPCC:", e.message); }
}

module.exports = { seedAppccFichas, aplicar, FICHAS, FLAG };
