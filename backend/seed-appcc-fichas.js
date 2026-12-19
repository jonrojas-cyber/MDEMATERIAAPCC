// SIEMBRA · Fichas APPCC de productos y subproductos (alérgenos, conservación,
// vida útil, clasificación E/C y estación). Idempotente y CREATE-IF-MISSING: nunca
// pisa una ficha editada a mano. Datos derivados de los escandallos reales y
// confirmados por la fundadora. Dos pasadas por flag:
//   v1: crea las fichas que falten, con todos los campos.
//   v2: en bases donde la v1 anterior ya las creó sin clasificación, añade
//       tipo/estacion/estado_validacion a las que no lo tengan (sin pisar nada).
//
// tipo = clasificación del plan de etiquetas: "elaboracion" (producción propia que
// se guarda) o "condicional" (se sirve al momento). "terceros"/"venta" se asignan a
// mano en su ficha. estado_validacion "aprobado" = datos confirmados por la fundadora.

const store = require("./data-store");

const FLAG = "appcc_fichas_v1";
const FLAG_CLASIF = "appcc_fichas_v2_clasificacion";
const FLAG_ALERG = "appcc_fichas_v3_alergenos_provisionales";
const FLAG_PEND = "appcc_fichas_v4_pendientes_revision";
const FLAG_TANDA2 = "appcc_fichas_v5_tanda2";
const FLAG_LIM4 = "appcc_fichas_v6_limonada4";

// v4 · Fichas que se sembraron "aprobadas" pero cuya receta real está en revisión
// (la fundadora confirmó que la composición sembrada no es la definitiva). Se
// bajan a "pendiente" para que la app no afirme un dato sin validar y aparezcan en
// la vista de turno. No se tocan los alérgenos (sobre-declarar es el error seguro).
const PENDIENTES_REVISION = [
  { ref: "prod-crunch-coleccion",
    nota: "Composición en revisión: la receta real es la del plan (cabeza de lomo + crema de queso payoyo + pimiento rojo asado + pepinillo agridulce). Faltan los gramos. Los alérgenos actuales (gluten/huevo/lácteos) son de la versión antigua; al confirmar la receta quedarán gluten/lácteos (sin huevo) + revisar pepinillo." },
];

// v3 · Productos ACTIVOS que se vendían con los alérgenos en blanco. Se les crea
// una ficha PROVISIONAL (estado_validacion "pendiente") heredando los alérgenos
// que la propia app ya declara en el producto equivalente (no se inventa ninguno;
// sobre-declarar es el error seguro). La fundadora los valida/completa después.
// Solo se crea si la ficha no existe o no tiene alérgenos: nunca pisa lo ya puesto.
const ALERG_PROV = [
  { ref: "prod-agora-dulce-origen", nombre: "Dulce origen", alergenos: ["gluten", "huevo", "lácteos"], estacion: "barra",
    nota: "Provisional (= croissant de mantequilla). Confirmar con la ficha real." },
  { ref: "prod-agora-dulce-equilibrio", nombre: "Dulce equilibrio", alergenos: ["gluten", "huevo", "lácteos", "frutos de cáscara"], estacion: "barra",
    nota: "Provisional (= Croissant · Pistacho). Confirmar." },
  { ref: "prod-agora-dulce-coleccion", nombre: "Dulce colección", alergenos: ["gluten", "frutos de cáscara"], estacion: "barra",
    nota: "Cookie de pistacho. Provisional; falta ficha del obrador: confirmar huevo/lácteos/soja." },
  { ref: "prod-agora-jamon-braseado-y-queso-edam", nombre: "Jamón braseado y queso Edam", alergenos: ["lácteos"], estacion: "cocina",
    nota: "Provisional por el Edam (lácteos). Revisar la ficha del jamón." },
  { ref: "prod-fit-ice-latte", nombre: "Ice Latte proteico · lata", alergenos: ["gluten"], estacion: "barra",
    nota: "Provisional por la leche de avena (gluten). Falta el origen de la proteína. Lata: validar proceso y vida útil antes de vender." },
  { ref: "prod-fit-matcha-colageno", nombre: "Matcha colágeno lima-limón · lata", alergenos: [], estacion: "barra",
    nota: "SIN alérgenos confirmados: falta el origen del colágeno (si es marino → PESCADO). No vender la lata hasta validar la ficha." },
];

const FICHAS = [
  {"ref":"prod-005","nombre":"Matcha Latte","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-006","nombre":"Cold brew nitro","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-cafe-esp-bra","nombre":"Espresso · Brasil","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-cafe-esp-eti","nombre":"Espresso · Etiopía","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-cafe-leche-bra","nombre":"Con leche · Brasil","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-cafe-vegetal-bra","nombre":"Con leche vegetal · Brasil","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten"]},
  {"ref":"prod-cafe-coldbrew","nombre":"Cold brew coco","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-cafe-leche-eti","nombre":"Con leche · Etiopía","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-cafe-coco-bra","nombre":"Con leche coco · Brasil","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-cafe-avena-bra","nombre":"Con leche avena · Brasil","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten"]},
  {"ref":"prod-cafe-coco-eti","nombre":"Con leche coco · Etiopía","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-cafe-avena-eti","nombre":"Con leche avena · Etiopía","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten"]},
  {"ref":"prod-rep-croissant","nombre":"Croissant de mantequilla","tipo":"condicional","estacion":"cocina","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","huevo","lácteos"]},
  {"ref":"prod-rep-cookie","nombre":"Cookie de pistacho, lima y cardamomo","tipo":"condicional","estacion":"cocina","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","huevo","lácteos","frutos de cáscara"]},
  {"ref":"prod-agora-espresso","nombre":"Espresso","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-lungo","nombre":"Lungo","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-americano","nombre":"Americano","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-cortado","nombre":"Cortado","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-flatwhite","nombre":"Flatwhite","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-capuccino","nombre":"Capuccino","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-latte","nombre":"Latte","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-iced-latte","nombre":"Iced Latte","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-coldbrew","nombre":"Coldbrew","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-leche-de-avena","nombre":"Leche de avena","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten"]},
  {"ref":"prod-agora-leche-de-coco","nombre":"Leche de coco","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-leche-fresca","nombre":"Leche fresca","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-iced-matcha-origen","nombre":"Iced matcha origen","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-etiopia","nombre":"Etiopía","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-brasil","nombre":"Brasil","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-limonada-origen","nombre":"Limonada origen","tipo":"elaboracion","estacion":"barra","vida_util_dias":15,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"prod-agora-limonada-equilibrio","nombre":"Limonada equilibrio","tipo":"elaboracion","estacion":"barra","vida_util_dias":15,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"prod-agora-limonada-coleccion","nombre":"Limonada colección","tipo":"elaboracion","estacion":"barra","vida_util_dias":15,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"prod-agora-zumo-materia","nombre":"Zumo materia","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-earl-grey","nombre":"Earl grey","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-manzanilla","nombre":"Manzanilla","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-te-verde","nombre":"Té verde","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-menta","nombre":"Menta","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-leche-sin-lactosa","nombre":"Leche sin lactosa","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-iced-matcha-equilibrio","nombre":"Iced matcha equilibrio","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-iced-matcha-coleccion","nombre":"Iced matcha colección","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-sirope-de-chai","nombre":"Sirope de chai","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-sirope-de-caramelo-salado","nombre":"Sirope de caramelo salado","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-agora-agua","nombre":"Agua","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-ices-americano","nombre":"Ices americano","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-mexico-descafeinado","nombre":"MÉXICO DESCAFEINADO","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":[]},
  {"ref":"prod-agora-matcha-latte","nombre":"Matcha latte","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"prod-crunch-origen","nombre":"Crunch · Origen","tipo":"condicional","estacion":"cocina","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","lácteos"]},
  {"ref":"prod-crunch-equilibrio","nombre":"Crunch · Equilibrio","tipo":"condicional","estacion":"cocina","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","soja","lácteos","sulfitos"]},
  {"ref":"prod-crunch-coleccion","nombre":"Crunch · Colección","tipo":"condicional","estacion":"cocina","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","huevo","lácteos"]},
  {"ref":"prod-tosta-origen","nombre":"Tosta · Origen","tipo":"condicional","estacion":"cocina","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten"]},
  {"ref":"prod-tosta-equilibrio","nombre":"Tosta · Equilibrio","tipo":"condicional","estacion":"cocina","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","lácteos","sésamo"]},
  {"ref":"prod-tosta-coleccion","nombre":"Tosta · Colección","tipo":"condicional","estacion":"cocina","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","lácteos","sésamo"]},
  {"ref":"prod-croissant-pistacho","nombre":"Croissant · Pistacho","tipo":"condicional","estacion":"cocina","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","huevo","lácteos","frutos de cáscara"]},
  {"ref":"prod-croissant-jyq","nombre":"Croissant · Jamón y queso","tipo":"condicional","estacion":"cocina","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","huevo","lácteos"]},
  {"ref":"prod-croissant-dulce-leche","nombre":"Croissant · Dulce de leche","tipo":"condicional","estacion":"cocina","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["gluten","huevo","lácteos"]},
  {"ref":"prod-chai-latte","nombre":"Chai latte","tipo":"condicional","estacion":"barra","vida_util_dias":null,"conservacion":"","tipo_fecha":"","alergenos":["lácteos"]},
  {"ref":"rec:rec-001","nombre":"Aguacate M","tipo":"elaboracion","estacion":"cocina","vida_util_dias":1,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"rec:rec-002","nombre":"Tomate trabajado M","tipo":"elaboracion","estacion":"cocina","vida_util_dias":1,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"rec:rec-003","nombre":"Matcha base","tipo":"elaboracion","estacion":"barra","vida_util_dias":1,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"rec:rec-004","nombre":"Cold brew","tipo":"elaboracion","estacion":"barra","vida_util_dias":3,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"rec:rec-coc-salsa-m","nombre":"Salsa M","tipo":"elaboracion","estacion":"cocina","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":["lácteos"]},
  {"ref":"rec:rec-coc-mayo-trufa","nombre":"Mayonesa de trufa","tipo":"elaboracion","estacion":"cocina","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":["huevo"]},
  {"ref":"etc-super-juice-de-lima","nombre":"Super juice de lima","tipo":"elaboracion","estacion":"barra","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-super-juice-de-pomelo","nombre":"Super juice de pomelo","tipo":"elaboracion","estacion":"barra","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-agua-de-lima-kaffir-concentrado","nombre":"Agua de lima kaffir (concentrado)","tipo":"elaboracion","estacion":"barra","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-agua-de-romero-concentrado","nombre":"Agua de romero (concentrado)","tipo":"elaboracion","estacion":"barra","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-agua-de-lapsang-souchong","nombre":"Agua de lapsang souchong","tipo":"elaboracion","estacion":"barra","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-agua-de-hierbabuena","nombre":"Agua de hierbabuena","tipo":"elaboracion","estacion":"barra","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-agua-de-te-verde","nombre":"Agua de té verde","tipo":"elaboracion","estacion":"barra","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-maracuya-boiron-a-punto","nombre":"Maracuyá Boiron (a punto)","tipo":"elaboracion","estacion":"barra","vida_util_dias":5,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-oleo-saccharum","nombre":"Óleo saccharum","tipo":"elaboracion","estacion":"barra","vida_util_dias":14,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-cordial","nombre":"Cordial","tipo":"elaboracion","estacion":"barra","vida_util_dias":21,"conservacion":"Refrigerado 0–4 °C","tipo_fecha":"caducidad","alergenos":[]},
  {"ref":"etc-dukkah","nombre":"Dukkah","tipo":"elaboracion","estacion":"cocina","vida_util_dias":30,"conservacion":"Ambiente, seco y hermético","tipo_fecha":"consumo_preferente","alergenos":["frutos de cáscara","sésamo"]}
];

function ficheroBase(f, ahora) {
  return {
    id: f.ref,
    vida_util_dias: f.vida_util_dias,
    conservacion: f.conservacion || "",
    tipo_fecha: f.tipo_fecha || "",
    alergenos: Array.isArray(f.alergenos) ? f.alergenos : [],
    tipo: f.tipo || null,                 // elaboracion | condicional
    estacion: f.estacion || "",           // cocina | barra
    estado_validacion: "aprobado",        // datos confirmados por la fundadora
    validado_por: "siembra (confirmado por Mónica)",
    validado_en: ahora,
    nombre_visto: f.nombre,
    actualizado_en: ahora,
    actualizado_por: "siembra inicial",
  };
}

function aplicar(st) {
  const cfg = st.readAll("config") || [];
  const hechos = new Set(cfg.filter((c) => c && c.id).map((c) => c.id));
  const ahora = new Date().toISOString();
  let creadas = 0, clasificadas = 0, ranAny = false;

  // v1 · crear las fichas que falten (con todos los campos).
  if (!hechos.has(FLAG)) {
    FICHAS.forEach((f) => {
      if (st.findById("appcc_fichas", f.ref)) return; // no pisar una ficha existente
      st.insert("appcc_fichas", ficheroBase(f, ahora));
      creadas++;
    });
    st.insert("config", { id: FLAG, hecho: true, fecha: ahora });
    ranAny = true;
  }

  // v2 · clasificar las fichas que la v1 anterior creó sin tipo/estacion.
  if (!hechos.has(FLAG_CLASIF)) {
    FICHAS.forEach((f) => {
      const ex = st.findById("appcc_fichas", f.ref);
      if (!ex || ex.tipo != null) return; // no existe o ya clasificada → no tocar
      const patch = { tipo: f.tipo || null, estacion: ex.estacion || f.estacion || "" };
      if (ex.estado_validacion == null) {
        patch.estado_validacion = "aprobado";
        patch.validado_por = "siembra (confirmado por Mónica)";
        patch.validado_en = ahora;
      }
      st.update("appcc_fichas", f.ref, patch);
      clasificadas++;
    });
    st.insert("config", { id: FLAG_CLASIF, hecho: true, fecha: ahora });
    ranAny = true;
  }

  // v3 · fichas provisionales de alérgenos para productos activos sin ficha/alérgenos.
  let provisionales = 0;
  if (!hechos.has(FLAG_ALERG)) {
    ALERG_PROV.forEach((p) => {
      const ex = st.findById("appcc_fichas", p.ref);
      // No pisar: si ya hay ficha CON alérgenos, se respeta.
      if (ex && Array.isArray(ex.alergenos) && ex.alergenos.length) return;
      const ficha = {
        id: p.ref,
        alergenos: Array.isArray(p.alergenos) ? p.alergenos : [],
        estado_validacion: "pendiente",     // la fundadora valida/completa
        tipo: (ex && ex.tipo) || "condicional",
        estacion: (ex && ex.estacion) || p.estacion || "",
        notas: p.nota,
        nombre_visto: p.nombre,
        vida_util_dias: ex ? ex.vida_util_dias : null,
        conservacion: (ex && ex.conservacion) || "",
        actualizado_en: ahora,
        actualizado_por: "siembra · alérgenos provisionales",
      };
      if (ex) st.update("appcc_fichas", p.ref, ficha);
      else st.insert("appcc_fichas", ficha);
      provisionales++;
    });
    st.insert("config", { id: FLAG_ALERG, hecho: true, fecha: ahora });
    ranAny = true;
  }

  // v4 · bajar a "pendiente" las fichas cuya receta está en revisión.
  let pendientes = 0;
  if (!hechos.has(FLAG_PEND)) {
    PENDIENTES_REVISION.forEach((p) => {
      const ex = st.findById("appcc_fichas", p.ref);
      if (!ex) return; // si no hay ficha, no se crea aquí
      st.update("appcc_fichas", p.ref, {
        estado_validacion: "pendiente",
        validado_por: null,
        validado_en: null,
        notas: p.nota,
        actualizado_en: ahora,
        actualizado_por: "siembra · receta en revisión",
      });
      pendientes++;
    });
    st.insert("config", { id: FLAG_PEND, hecho: true, fecha: ahora });
    ranAny = true;
  }

  // v5 · clasificación/validación tras la TANDA 2 de decisiones de la fundadora.
  let tanda2 = 0;
  if (!hechos.has(FLAG_TANDA2)) {
    // Dulce equilibrio ≡ Croissant · Pistacho (validado): sus alérgenos quedan confirmados.
    if (st.findById("appcc_fichas", "prod-agora-dulce-equilibrio")) {
      st.update("appcc_fichas", "prod-agora-dulce-equilibrio", {
        alergenos: ["gluten", "huevo", "lácteos", "frutos de cáscara"],
        estado_validacion: "aprobado", validado_por: "= Croissant · Pistacho (validado)", validado_en: ahora,
        notas: "Mismo producto que Croissant · Pistacho (manda Ágora).", actualizado_en: ahora, actualizado_por: "siembra · tanda 2",
      });
      tanda2++;
    }
    // Latas fit: venta envasada (V); siguen pendientes de ficha de proveedor y proceso.
    [["prod-fit-ice-latte", "Venta envasada. Falta origen de la proteína + vida útil validada + etiqueta de consumidor."],
     ["prod-fit-matcha-colageno", "Venta envasada. Falta origen del colágeno (¿marino → pescado?) + vida útil validada + etiqueta de consumidor."]]
      .forEach(([ref, nota]) => {
        if (!st.findById("appcc_fichas", ref)) return;
        st.update("appcc_fichas", ref, { tipo: "venta", estado_validacion: "pendiente", notas: nota, actualizado_en: ahora, actualizado_por: "siembra · tanda 2" });
        tanda2++;
      });
    // Pollo especiado = ELABORACIÓN propia (cocción con lote); falta vida útil del cocinado.
    if (!st.findById("appcc_fichas", "mat:mat-coc-pollo")) {
      st.insert("appcc_fichas", { id: "mat:mat-coc-pollo", alergenos: [], tipo: "elaboracion", estacion: "cocina",
        estado_validacion: "pendiente", notas: "Elaboración propia: cocción con lote ligado al lote de pollo del proveedor. Falta la vida útil del cocinado. Revisar el adobo (posible soja/gluten).",
        nombre_visto: "Pollo especiado", vida_util_dias: null, conservacion: "", actualizado_en: ahora, actualizado_por: "siembra · tanda 2" });
      tanda2++;
    }
    // Chimichurri = comprado (de TERCEROS); sulfitos confirmados, según ficha del proveedor.
    if (!st.findById("appcc_fichas", "mat:mat-coc-chimichurri")) {
      st.insert("appcc_fichas", { id: "mat:mat-coc-chimichurri", alergenos: ["sulfitos"], tipo: "terceros", estacion: "cocina",
        estado_validacion: "pendiente", notas: "Comprado. Sulfitos según la ficha del proveedor.",
        nombre_visto: "Chimichurri", vida_util_dias: null, conservacion: "", actualizado_en: ahora, actualizado_por: "siembra · tanda 2" });
      tanda2++;
    }
    st.insert("config", { id: FLAG_TANDA2, hecho: true, fecha: ahora });
    ranAny = true;
  }

  // v6 · ficha de la 4ª limonada (alta de la fundadora en la tanda 3). Como las otras
  // limonadas: elaboración propia, 15 días refrigerado, sin alérgenos.
  let lim4 = 0;
  if (!hechos.has(FLAG_LIM4)) {
    if (!st.findById("appcc_fichas", "prod-agora-limonada-naranja-albahaca")) {
      st.insert("appcc_fichas", { id: "prod-agora-limonada-naranja-albahaca", alergenos: [], tipo: "elaboracion", estacion: "barra",
        estado_validacion: "aprobado", validado_por: "siembra (confirmado por Mónica)", validado_en: ahora,
        vida_util_dias: 15, conservacion: "Refrigerado 0–4 °C", tipo_fecha: "caducidad",
        nombre_visto: "Limonada naranja pomelo albahaca", actualizado_en: ahora, actualizado_por: "siembra · tanda 3" });
      lim4++;
    }
    st.insert("config", { id: FLAG_LIM4, hecho: true, fecha: ahora });
    ranAny = true;
  }

  return { ranAny, n: creadas, creadas, clasificadas, provisionales, pendientes, tanda2, lim4 };
}

async function seedAppccFichas() {
  try {
    const r = aplicar(store);
    if (r.ranAny) { await store.flush(); console.log(`Seed fichas APPCC · ${r.creadas} creadas · ${r.clasificadas} clasificadas · ${r.provisionales} alérgenos provisionales.`); }
  } catch (e) { console.error("No se pudieron sembrar las fichas APPCC:", e.message); }
}

module.exports = { seedAppccFichas, aplicar, FICHAS, ALERG_PROV, PENDIENTES_REVISION, FLAG, FLAG_CLASIF, FLAG_ALERG, FLAG_PEND, FLAG_TANDA2, FLAG_LIM4 };
