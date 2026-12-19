// SIEMBRA DE LA CARTA DE COCINA (idempotente, por lotes con flag).
//
// Igual que seed-cafe: los ficheros JSON solo siembran una tabla vacía; en
// producción materias/productos/recetas ya tienen datos, así que estos se
// insertan explícitamente al arrancar SI FALTAN (create-if-missing, sin pisar
// lo que edites o borres). Funciona tanto en modo Postgres como en JSON.
//
// Gramajes REALES aportados por cocina (Mónica/Lara). Los COSTES van pendientes
// (0) hasta que entren las facturas por Recepción: el food cost se completa solo.
// Los PVP también van a 0 (pendientes) hasta fijarlos en Carta.

// Peso nominal de un "molinillo" (sal/pimienta) — asunción documentada, coste
// despreciable; se puede afinar en la ficha de cada producto.
const GRINDER_SAL = 0.4;
const GRINDER_PIM = 0.3;

// Materias nuevas (coste pendiente). unidad "g" salvo panes/croissant ("ud").
const M = (id, nombre, unidad, categoria) => ({
  id, nombre, unidad, categoria, coste_medio: 0, disponibilidad_actual: 0,
  ubicacion: "Cocina", pendiente_coste: true,
});

const MATERIAS = [
  // Panes y base
  M("mat-coc-pan", "Pan (chapata/rústico)", "ud", "Panadería"),
  M("mat-coc-pan-centeno", "Pan de centeno", "ud", "Panadería"),
  M("mat-coc-croissant", "Croissant", "ud", "Panadería"),
  // Charcutería y quesos
  M("mat-coc-jamon", "Jamón", "g", "Charcutería"),
  M("mat-coc-jamon-braseado", "Jamón braseado", "g", "Charcutería"),
  M("mat-coc-mortadela", "Mortadela", "g", "Charcutería"),
  M("mat-coc-edam", "Edam", "g", "Quesos"),
  M("mat-coc-payoyo", "Payoyo", "g", "Quesos"),
  M("mat-coc-burrata", "Burrata", "g", "Quesos"),
  M("mat-coc-feta", "Feta", "g", "Quesos"),
  // Frescos
  M("mat-coc-rucula", "Rúcula", "g", "Verdura"),
  M("mat-coc-tomate", "Tomate", "g", "Verdura"),
  M("mat-coc-aguacate", "Aguacate", "g", "Verdura"),
  M("mat-coc-higo", "Higo", "g", "Fruta"),
  M("mat-coc-lima", "Lima", "g", "Fruta"),
  // Despensa
  M("mat-coc-aceite", "Aceite de oliva", "g", "Despensa"),
  M("mat-coc-sal", "Sal", "g", "Despensa"),
  M("mat-coc-pimienta", "Pimienta", "g", "Despensa"),
  M("mat-coc-ajo", "Ajo", "g", "Despensa"),
  M("mat-coc-semillas", "Semillas (mezcla)", "g", "Despensa"),
  M("mat-coc-chimichurri", "Chimichurri", "g", "Salsas"),
  M("mat-coc-crema-pistacho", "Crema de pistacho", "g", "Despensa"),
  M("mat-coc-dulce-leche", "Dulce de leche", "g", "Despensa"),
  // Ingredientes de las elaboraciones
  M("mat-coc-queso-crema", "Queso crema", "g", "Lácteos"),
  M("mat-coc-yogur", "Yogur", "g", "Lácteos"),
  M("mat-coc-ricota", "Ricota", "g", "Lácteos"),
  M("mat-coc-agave", "Agave", "g", "Despensa"),
  M("mat-coc-mayonesa", "Mayonesa (base)", "g", "Salsas"),
  M("mat-coc-trufa", "Trufa", "g", "Despensa"),
  // Materias PRODUCIDAS por elaboración (coste se derivará de su receta al costear)
  M("mat-coc-salsa-m", "Salsa M (elaboración)", "g", "Elaboración"),
  M("mat-coc-mayo-trufa", "Mayonesa de trufa (elaboración)", "g", "Elaboración"),
];

// Elaboraciones (recetas que PRODUCEN una materia).
const RECETAS = [
  {
    id: "rec-coc-salsa-m", nombre: "Salsa M", resultado_base: 2217, unidad: "g",
    vida_util_horas: 120, produce_materia_id: "mat-coc-salsa-m",
    tamanos_lote: [1108, 2216], pasos_proceso: ["Triturar todo hasta textura homogénea", "Reservar en frío"],
    ingredientes: [
      { materia_id: "mat-coc-queso-crema", cantidad: 883 },
      { materia_id: "mat-coc-yogur", cantidad: 971 },
      { materia_id: "mat-coc-ricota", cantidad: 265 },
      { materia_id: "mat-coc-agave", cantidad: 89 },
      { materia_id: "mat-coc-sal", cantidad: 6 },
      { materia_id: "mat-coc-pimienta", cantidad: 1.5 },
      { materia_id: "mat-coc-ajo", cantidad: 1.5 },
    ],
  },
  {
    id: "rec-coc-mayo-trufa", nombre: "Mayonesa de trufa", resultado_base: 550, unidad: "g",
    vida_util_horas: 120, produce_materia_id: "mat-coc-mayo-trufa",
    tamanos_lote: [550, 1100], pasos_proceso: ["Mezclar mayonesa con trufa (10%)", "Reservar en frío"],
    ingredientes: [
      { materia_id: "mat-coc-mayonesa", cantidad: 500 },
      { materia_id: "mat-coc-trufa", cantidad: 50 },
    ],
  },
];

const P = (id, clave, nombre, categoria, ingredientes) => ({
  id, clave, nombre, categoria, descripcion: "", precio_venta: 0, activo: true,
  cantidades_estimadas: false, pendiente_pvp: true, ingredientes,
});

const PRODUCTOS = [
  // CRUNCH (sándwiches, pan entero)
  P("prod-crunch-origen", "Crunch Origen", "Crunch · Origen", "sandwich", [
    { materia_id: "mat-coc-pan", cantidad: 1 },
    { materia_id: "mat-coc-jamon", cantidad: 65 },
    { materia_id: "mat-coc-edam", cantidad: 40 },
    { materia_id: "mat-coc-payoyo", cantidad: 10 },
    { materia_id: "mat-coc-sal", cantidad: GRINDER_SAL },
    { materia_id: "mat-coc-pimienta", cantidad: GRINDER_PIM },
    { materia_id: "mat-coc-aceite", cantidad: 2 },
  ]),
  P("prod-crunch-equilibrio", "Crunch Equilibrio", "Crunch · Equilibrio", "sandwich", [
    { materia_id: "mat-coc-pan", cantidad: 1 },
    { materia_id: "mat-coc-edam", cantidad: 30 },
    { materia_id: "mat-coc-payoyo", cantidad: 80 },
    { materia_id: "mat-coc-rucula", cantidad: 3 },
    { materia_id: "mat-coc-chimichurri", cantidad: 12 },
    { materia_id: "mat-coc-aceite", cantidad: 2 },
    { materia_id: "mat-coc-pimienta", cantidad: GRINDER_PIM },
  ]),
  P("prod-crunch-coleccion", "Crunch Colección", "Crunch · Colección", "sandwich", [
    { materia_id: "mat-coc-pan", cantidad: 1 },
    { materia_id: "mat-coc-mortadela", cantidad: 55 },
    { materia_id: "mat-coc-burrata", cantidad: 20 },
    { materia_id: "mat-coc-rucula", cantidad: 3 },
    { materia_id: "mat-coc-edam", cantidad: 20 },
    { materia_id: "mat-coc-mayo-trufa", cantidad: 12 },
  ]),
  // TOSTAS (medio pan)
  P("prod-tosta-origen", "Tosta Origen", "Tosta · Origen", "tosta", [
    { materia_id: "mat-coc-pan", cantidad: 0.5 },
    { materia_id: "mat-coc-aceite", cantidad: 5 },
    { materia_id: "mat-coc-tomate", cantidad: 85 },
    { materia_id: "mat-coc-pimienta", cantidad: GRINDER_PIM },
    { materia_id: "mat-coc-sal", cantidad: GRINDER_SAL },
  ]),
  P("prod-tosta-equilibrio", "Tosta Equilibrio", "Tosta · Equilibrio", "tosta", [
    { materia_id: "mat-coc-pan", cantidad: 0.5 },
    { materia_id: "mat-coc-salsa-m", cantidad: 30 },
    { materia_id: "mat-coc-aguacate", cantidad: 140 },
    { materia_id: "mat-coc-feta", cantidad: 8 },
    { materia_id: "mat-coc-aceite", cantidad: 1 },
    { materia_id: "mat-coc-semillas", cantidad: 4 },
    { materia_id: "mat-coc-pimienta", cantidad: GRINDER_PIM },
    { materia_id: "mat-coc-sal", cantidad: GRINDER_SAL },
    { materia_id: "mat-coc-lima", cantidad: 14 },
  ]),
  P("prod-tosta-coleccion", "Tosta Colección", "Tosta · Colección", "tosta", [
    { materia_id: "mat-coc-pan-centeno", cantidad: 0.5 },
    { materia_id: "mat-coc-higo", cantidad: 54 },
    { materia_id: "mat-coc-salsa-m", cantidad: 30 },
    { materia_id: "mat-coc-semillas", cantidad: 2 },
    { materia_id: "mat-coc-aceite", cantidad: 1 },
    { materia_id: "mat-coc-sal", cantidad: GRINDER_SAL },
    { materia_id: "mat-coc-pimienta", cantidad: GRINDER_PIM },
  ]),
  // CROISSANTS
  P("prod-croissant-pistacho", "Croissant pistacho", "Croissant · Pistacho", "reposteria", [
    { materia_id: "mat-coc-croissant", cantidad: 1 },
    { materia_id: "mat-coc-crema-pistacho", cantidad: 34.5 },
    { materia_id: "mat-coc-dulce-leche", cantidad: 30 },
  ]),
  P("prod-croissant-jyq", "Croissant jamón y queso", "Croissant · Jamón y queso", "reposteria", [
    { materia_id: "mat-coc-croissant", cantidad: 1 },
    { materia_id: "mat-coc-edam", cantidad: 10 },
    { materia_id: "mat-coc-jamon-braseado", cantidad: 30 },
  ]),
];

const BATCHES = [
  { flag: "cocina_seed_v1", materias: MATERIAS, recetas: RECETAS, productos: PRODUCTOS },
  // PVP reales de la carta (foto). Marca el PVP como ya no pendiente.
  {
    flag: "cocina_seed_v2_pvp",
    actualizaciones: [
      { entity: "productos", id: "prod-crunch-origen", campos: { precio_venta: 4.80, pendiente_pvp: false } },
      { entity: "productos", id: "prod-crunch-equilibrio", campos: { precio_venta: 6.00, pendiente_pvp: false } },
      { entity: "productos", id: "prod-crunch-coleccion", campos: { precio_venta: 7.80, pendiente_pvp: false } },
      { entity: "productos", id: "prod-tosta-origen", campos: { precio_venta: 3.50, pendiente_pvp: false } },
      { entity: "productos", id: "prod-tosta-equilibrio", campos: { precio_venta: 4.80, pendiente_pvp: false } },
      { entity: "productos", id: "prod-tosta-coleccion", campos: { precio_venta: 4.00, pendiente_pvp: false } },
      { entity: "productos", id: "prod-croissant-pistacho", campos: { precio_venta: 2.80, pendiente_pvp: false } },
      { entity: "productos", id: "prod-croissant-jyq", campos: { precio_venta: 4.00, pendiente_pvp: false } },
    ],
  },
  // Pan: TODO pan de centeno, coste real 0,40 €/ud (Crunch 1 ud · Tosta 0,5 ud).
  {
    flag: "cocina_seed_v3_centeno",
    actualizaciones: [
      { entity: "materias", id: "mat-coc-pan-centeno", campos: { nombre: "Pan de centeno", coste_medio: 0.40, pendiente_coste: false } },
      { entity: "productos", id: "prod-crunch-origen", campos: { ingredientes: [
        { materia_id: "mat-coc-pan-centeno", cantidad: 1 }, { materia_id: "mat-coc-jamon", cantidad: 65 },
        { materia_id: "mat-coc-edam", cantidad: 40 }, { materia_id: "mat-coc-payoyo", cantidad: 10 },
        { materia_id: "mat-coc-sal", cantidad: GRINDER_SAL }, { materia_id: "mat-coc-pimienta", cantidad: GRINDER_PIM },
        { materia_id: "mat-coc-aceite", cantidad: 2 } ] } },
      { entity: "productos", id: "prod-crunch-equilibrio", campos: { ingredientes: [
        { materia_id: "mat-coc-pan-centeno", cantidad: 1 }, { materia_id: "mat-coc-edam", cantidad: 30 },
        { materia_id: "mat-coc-payoyo", cantidad: 80 }, { materia_id: "mat-coc-rucula", cantidad: 3 },
        { materia_id: "mat-coc-chimichurri", cantidad: 12 }, { materia_id: "mat-coc-aceite", cantidad: 2 },
        { materia_id: "mat-coc-pimienta", cantidad: GRINDER_PIM } ] } },
      { entity: "productos", id: "prod-crunch-coleccion", campos: { ingredientes: [
        { materia_id: "mat-coc-pan-centeno", cantidad: 1 }, { materia_id: "mat-coc-mortadela", cantidad: 55 },
        { materia_id: "mat-coc-burrata", cantidad: 20 }, { materia_id: "mat-coc-rucula", cantidad: 3 },
        { materia_id: "mat-coc-edam", cantidad: 20 }, { materia_id: "mat-coc-mayo-trufa", cantidad: 12 } ] } },
      { entity: "productos", id: "prod-tosta-origen", campos: { ingredientes: [
        { materia_id: "mat-coc-pan-centeno", cantidad: 0.5 }, { materia_id: "mat-coc-aceite", cantidad: 5 },
        { materia_id: "mat-coc-tomate", cantidad: 85 }, { materia_id: "mat-coc-pimienta", cantidad: GRINDER_PIM },
        { materia_id: "mat-coc-sal", cantidad: GRINDER_SAL } ] } },
      { entity: "productos", id: "prod-tosta-equilibrio", campos: { ingredientes: [
        { materia_id: "mat-coc-pan-centeno", cantidad: 0.5 }, { materia_id: "mat-coc-salsa-m", cantidad: 30 },
        { materia_id: "mat-coc-aguacate", cantidad: 140 }, { materia_id: "mat-coc-feta", cantidad: 8 },
        { materia_id: "mat-coc-aceite", cantidad: 1 }, { materia_id: "mat-coc-semillas", cantidad: 4 },
        { materia_id: "mat-coc-pimienta", cantidad: GRINDER_PIM }, { materia_id: "mat-coc-sal", cantidad: GRINDER_SAL },
        { materia_id: "mat-coc-lima", cantidad: 14 } ] } },
      { entity: "productos", id: "prod-tosta-coleccion", campos: { ingredientes: [
        { materia_id: "mat-coc-pan-centeno", cantidad: 0.5 }, { materia_id: "mat-coc-higo", cantidad: 54 },
        { materia_id: "mat-coc-salsa-m", cantidad: 30 }, { materia_id: "mat-coc-semillas", cantidad: 2 },
        { materia_id: "mat-coc-aceite", cantidad: 1 }, { materia_id: "mat-coc-sal", cantidad: GRINDER_SAL },
        { materia_id: "mat-coc-pimienta", cantidad: GRINDER_PIM } ] } },
    ],
  },
  // Costes reales de materias (facturas). €/kg → €/g (÷1000).
  {
    flag: "cocina_seed_v4_costes1",
    actualizaciones: [
      { entity: "materias", id: "mat-coc-jamon-braseado", campos: { coste_medio: 0.0165, pendiente_coste: false } }, // 16,5 €/kg
      { entity: "materias", id: "mat-coc-jamon", campos: { nombre: "Jamón braseado", coste_medio: 0.0165, pendiente_coste: false } }, // mismo jamón
      { entity: "materias", id: "mat-coc-mortadela", campos: { coste_medio: 0.0165, pendiente_coste: false } }, // 16,5 €/kg
      { entity: "materias", id: "mat-coc-aguacate", campos: { coste_medio: 0.0055, pendiente_coste: false } }, // 5,5 €/kg
    ],
  },
  // Factura Comercial Maldonado Domínguez (11/08/2026), precios netos.
  {
    flag: "cocina_seed_v5_maldonado",
    actualizaciones: [
      { entity: "materias", id: "mat-coc-edam", campos: { coste_medio: 0.0075, pendiente_coste: false } }, // 7,50 €/ud · asumido 1 kg → €/g
      { entity: "materias", id: "mat-coc-yogur", campos: { coste_medio: 0.00307, pendiente_coste: false } }, // 2,61 € / 850 g
      { entity: "materias", id: "mat-leche-fresca", campos: { coste_medio: 0.001 } }, // 1,50 €/1,5 L = 1 €/L (café)
    ],
  },
  // Más costes (Mercadona / varios).
  {
    flag: "cocina_seed_v6_costes2",
    actualizaciones: [
      { entity: "materias", id: "mat-coc-payoyo", campos: { coste_medio: 0.026, pendiente_coste: false } }, // 26 €/kg
      { entity: "materias", id: "mat-coc-croissant", campos: { coste_medio: 0.60, pendiente_coste: false } }, // 0,60 €/ud
    ],
  },
  // CORRECCIÓN: en Crunch Equilibrio "Poyo 80 g" era POLLO especiado, no payoyo.
  {
    flag: "cocina_seed_v7_pollo",
    materias: [ M("mat-coc-pollo", "Pollo especiado", "g", "Charcutería") ],
    actualizaciones: [
      { entity: "productos", id: "prod-crunch-equilibrio", campos: { ingredientes: [
        { materia_id: "mat-coc-pan-centeno", cantidad: 1 }, { materia_id: "mat-coc-edam", cantidad: 30 },
        { materia_id: "mat-coc-pollo", cantidad: 80 }, { materia_id: "mat-coc-rucula", cantidad: 3 },
        { materia_id: "mat-coc-chimichurri", cantidad: 12 }, { materia_id: "mat-coc-aceite", cantidad: 2 },
        { materia_id: "mat-coc-pimienta", cantidad: GRINDER_PIM } ] } },
    ],
  },
  // Precios Mercadona (Hacendado). €/g = precio ÷ gramos del envase (burrata y
  // feta por peso ESCURRIDO 150 g). Aceite/mayonesa/chimichurri: ml≈g.
  {
    flag: "cocina_seed_v8_mercadona",
    materias: [ { id: "mat-coc-nectarina", nombre: "Nectarina", unidad: "g", categoria: "Fruta", coste_medio: 0.0025, disponibilidad_actual: 0, ubicacion: "Cocina", pendiente_coste: false } ], // 0,45 € / 180 g
    actualizaciones: [
      { entity: "materias", id: "mat-coc-burrata", campos: { coste_medio: 0.01467, pendiente_coste: false } },       // 2,20 € / 150 g escurridos
      { entity: "materias", id: "mat-coc-feta", campos: { coste_medio: 0.016, pendiente_coste: false } },             // 2,40 € / 150 g escurridos
      { entity: "materias", id: "mat-coc-aceite", campos: { coste_medio: 0.00445, pendiente_coste: false } },         // 4,45 € / 1000 ml
      { entity: "materias", id: "mat-coc-tomate", campos: { coste_medio: 0.002, pendiente_coste: false } },           // 0,24 € / 120 g
      { entity: "materias", id: "mat-coc-lima", campos: { coste_medio: 0.004429, pendiente_coste: false } },          // 0,31 € / 70 g
      { entity: "materias", id: "mat-coc-higo", campos: { coste_medio: 0.0059, pendiente_coste: false } },            // 2,36 € / 400 g
      { entity: "materias", id: "mat-coc-semillas", campos: { coste_medio: 0.0073, pendiente_coste: false } },        // 1,46 € / 200 g
      { entity: "materias", id: "mat-coc-chimichurri", campos: { coste_medio: 0.004677, pendiente_coste: false } },   // 1,45 € / 310 ml
      { entity: "materias", id: "mat-coc-dulce-leche", campos: { coste_medio: 0.006302, pendiente_coste: false } },   // 2,71 € / 430 g
      { entity: "materias", id: "mat-coc-queso-crema", campos: { coste_medio: 0.008519, pendiente_coste: false } },   // 2,30 € / 270 g (Philadelphia)
      { entity: "materias", id: "mat-coc-ricota", campos: { coste_medio: 0.008, pendiente_coste: false } },           // 1,60 € / 200 g
      { entity: "materias", id: "mat-coc-agave", campos: { coste_medio: 0.007429, pendiente_coste: false } },         // 2,60 € / 350 g
      { entity: "materias", id: "mat-coc-mayonesa", campos: { coste_medio: 0.0024, pendiente_coste: false } },        // 1,20 € / 500 ml
      { entity: "materias", id: "mat-coc-trufa", campos: { coste_medio: 0.03875, pendiente_coste: false } },          // 3,10 € / 80 g
    ],
  },
  // IVA de coste al 4% (real de alimentación) en toda la comida. Baja el food cost.
  {
    flag: "cocina_seed_v9_iva4",
    actualizaciones: [
      "prod-crunch-origen", "prod-crunch-equilibrio", "prod-crunch-coleccion",
      "prod-tosta-origen", "prod-tosta-equilibrio", "prod-tosta-coleccion",
      "prod-croissant-pistacho", "prod-croissant-jyq",
    ].map((id) => ({ entity: "productos", id, campos: { iva: 0.04 } })),
  },
  // Coste del pollo especiado (Crunch Equilibrio).
  {
    flag: "cocina_seed_v10_pollo_coste",
    actualizaciones: [
      { entity: "materias", id: "mat-coc-pollo", campos: { coste_medio: 0.00675, pendiente_coste: false } }, // 6,75 €/kg
    ],
  },
  // Crema de pistacho (Croissant Pistacho).
  {
    flag: "cocina_seed_v11_pistacho",
    actualizaciones: [
      { entity: "materias", id: "mat-coc-crema-pistacho", campos: { coste_medio: 0.02, pendiente_coste: false } }, // 20 €/kg
    ],
  },
  // Croissant Equilibrio "a elegir": se separan pistacho y dulce de leche.
  {
    flag: "cocina_seed_v12_croissant_split",
    productos: [
      { id: "prod-croissant-dulce-leche", clave: "Croissant dulce de leche", nombre: "Croissant · Dulce de leche",
        categoria: "reposteria", descripcion: "", precio_venta: 2.80, iva: 0.04, activo: true,
        cantidades_estimadas: false, pendiente_pvp: false,
        ingredientes: [ { materia_id: "mat-coc-croissant", cantidad: 1 }, { materia_id: "mat-coc-dulce-leche", cantidad: 30 } ] },
    ],
    actualizaciones: [
      // Croissant Pistacho: solo pistacho (se quita el dulce de leche).
      { entity: "productos", id: "prod-croissant-pistacho", campos: { nombre: "Croissant · Pistacho", ingredientes: [
        { materia_id: "mat-coc-croissant", cantidad: 1 }, { materia_id: "mat-coc-crema-pistacho", cantidad: 34.5 } ] } },
    ],
  },
  // Croissant de mantequilla (Dulce Origen, ya existía como prod-rep-croissant):
  // le damos escandallo real (croissant 0,60 €) e IVA de coste 4%.
  {
    flag: "cocina_seed_v13_mantequilla",
    actualizaciones: [
      { entity: "productos", id: "prod-rep-croissant", campos: { nombre: "Croissant de mantequilla", precio_venta: 2.20, iva: 0.04, ingredientes: [ { materia_id: "mat-coc-croissant", cantidad: 1 } ] } },
      { entity: "productos", id: "prod-rep-cookie", campos: { nombre: "Cookie de pistacho, lima y cardamomo", precio_venta: 3.80, iva: 0.04 } },
    ],
  },
  // LIMPIEZA: archivar (activo:false) todo lo que NO está en la carta actual.
  // Se conserva el registro (no se borra) y Ágora sigue casando por nombre.
  {
    flag: "cocina_limpieza_carta_v1",
    actualizaciones: [
      "prod-agora-crunch-origen", "prod-agora-crunch-equilibrio", "prod-agora-crunch-coleccion",
      "prod-agora-tosta-equilibrio", "prod-agora-tosta-origen", "prod-agora-tosta-coleccion",
      "prod-agora-dulce-origen", "prod-agora-dulce-equilibrio", "prod-agora-dulce-coleccion",
      "prod-agora-jamon-braseado-y-queso-edam", "prod-agora-dulce-de-leche", "prod-agora-pistacho",
      "prod-001", "prod-002", "prod-003", "prod-004", // Brasa, Sal, Raíz, Savia (sándwiches viejos)
      "prod-rep-rol", // Rol de canela (no está en la carta)
    ].map((id) => ({ entity: "productos", id, campos: { activo: false, archivado_motivo: "no en carta actual (limpieza)" } })),
  },
  // BEBIDAS · cafés: 17 g café Brasil todos + su leche. Flat White 180 ml (dato
  // de Mónica); cortado/capuccino/latte/iced con ml estándar (afinar si procede).
  // El café (17 g) es el que manda en el coste; la leche pesa muy poco.
  {
    flag: "bebidas_cafe_v1",
    actualizaciones: [
      { entity: "productos", id: "prod-agora-espresso", campos: { ingredientes: [ { materia_id: "mat-cafe-brasil", cantidad: 17 } ] } },
      { entity: "productos", id: "prod-agora-lungo", campos: { ingredientes: [ { materia_id: "mat-cafe-brasil", cantidad: 17 } ] } },
      { entity: "productos", id: "prod-agora-americano", campos: { ingredientes: [ { materia_id: "mat-cafe-brasil", cantidad: 17 } ] } },
      { entity: "productos", id: "prod-agora-cortado", campos: { ingredientes: [ { materia_id: "mat-cafe-brasil", cantidad: 17 }, { materia_id: "mat-leche-fresca", cantidad: 40 } ] } },
      { entity: "productos", id: "prod-agora-flatwhite", campos: { ingredientes: [ { materia_id: "mat-cafe-brasil", cantidad: 17 }, { materia_id: "mat-leche-fresca", cantidad: 180 } ] } },
      { entity: "productos", id: "prod-agora-capuccino", campos: { ingredientes: [ { materia_id: "mat-cafe-brasil", cantidad: 17 }, { materia_id: "mat-leche-fresca", cantidad: 150 } ] } },
      { entity: "productos", id: "prod-agora-latte", campos: { ingredientes: [ { materia_id: "mat-cafe-brasil", cantidad: 17 }, { materia_id: "mat-leche-fresca", cantidad: 200 } ] } },
      { entity: "productos", id: "prod-agora-iced-latte", campos: { ingredientes: [ { materia_id: "mat-cafe-brasil", cantidad: 17 }, { materia_id: "mat-leche-fresca", cantidad: 180 } ] } },
    ],
  },
  // BEBIDAS · matcha: 2,5 g matcha + 180 ml leche (base, dato de Mónica). Los
  // extras de equilibrio (plátano, chai) y colección (pistacho, choco blanco,
  // coco) están sin costear todavía — se añaden cuando lleguen sus precios.
  {
    flag: "bebidas_matcha_v1",
    actualizaciones: [
      { entity: "productos", id: "prod-agora-iced-matcha-origen", campos: { ingredientes: [ { materia_id: "mat-matcha", cantidad: 2.5 }, { materia_id: "mat-leche-fresca", cantidad: 180 } ] } },
      { entity: "productos", id: "prod-agora-iced-matcha-equilibrio", campos: { ingredientes: [ { materia_id: "mat-matcha", cantidad: 2.5 }, { materia_id: "mat-leche-fresca", cantidad: 180 } ] } },
      { entity: "productos", id: "prod-agora-iced-matcha-coleccion", campos: { ingredientes: [ { materia_id: "mat-matcha", cantidad: 2.5 }, { materia_id: "mat-leche-fresca", cantidad: 180 } ] } },
    ],
  },
  // BEBIDAS · cold brew: usa el cold brew que YA está en el sistema (receta
  // rec-004 → materia mat-008). Vaso ~200 ml; el coste se encadena de su receta.
  {
    flag: "bebidas_coldbrew_v1",
    actualizaciones: [
      { entity: "productos", id: "prod-agora-coldbrew", campos: { ingredientes: [ { materia_id: "mat-008", cantidad: 200 } ] } },
    ],
  },
  // BEBIDAS · matcha: cuadrar el Matcha Latte caliente (prod-005) a PVP 3,30 con
  // su escandallo (2,5 g matcha + 180 ml leche) y ARCHIVAR los 8 matcha viejos
  // (variantes entera/coco/avena/soja sin PVP) que no están en la carta.
  {
    flag: "bebidas_matcha_limpieza_v1",
    actualizaciones: [
      { entity: "productos", id: "prod-005", campos: { nombre: "Matcha Latte", precio_venta: 3.30, ingredientes: [ { materia_id: "mat-matcha", cantidad: 2.5 }, { materia_id: "mat-leche-fresca", cantidad: 180 } ] } },
      ...[
        "prod-matcha-latte-entera", "prod-matcha-latte-coco", "prod-matcha-latte-avena", "prod-matcha-latte-soja",
        "prod-matcha-ice-entera", "prod-matcha-ice-coco", "prod-matcha-ice-avena", "prod-matcha-ice-soja",
      ].map((id) => ({ entity: "productos", id, campos: { activo: false, archivado_motivo: "duplicado matcha (no en carta)" } })),
    ],
  },
  // Croissant Pistacho: la crema de pistacho (34,5 g) disparaba el food cost al
  // 48 %. Se baja a 17 g (decisión de la fundadora) → food cost ≈ 35 % a 2,80 €.
  {
    flag: "cocina_croissant_pistacho_17g_v1",
    actualizaciones: [
      { entity: "productos", id: "prod-croissant-pistacho", campos: { ingredientes: [
        { materia_id: "mat-coc-croissant", cantidad: 1 }, { materia_id: "mat-coc-crema-pistacho", cantidad: 17 } ] } },
    ],
  },
  // Food cost REAL + mapeo de Ágora (sin inventar precios):
  //  · prod-005 (Matcha Latte) y prod-006 (Cold brew nitro): la receta ya es la
  //    real (matcha 2,5 g + leche 180; cold brew 250 ml), pero arrastraban la
  //    marca "cantidades_estimadas". Se confirma → dejan de contar como estimados.
  //  · agora_ref: enlaza los nombres de Ágora "Dulce origen" (croissant solo) y
  //    "Dulce colección" (cookie) con su ficha, para que el conector los case.
  {
    flag: "cocina_real_y_agora_v1",
    actualizaciones: [
      { entity: "productos", id: "prod-005", campos: { cantidades_estimadas: false } },
      { entity: "productos", id: "prod-006", campos: { cantidades_estimadas: false } },
      { entity: "productos", id: "prod-rep-croissant", campos: { agora_ref: "Dulce origen" } },
      { entity: "productos", id: "prod-rep-cookie", campos: { agora_ref: "Dulce colección" } },
    ],
  },
  // BEBIDAS · limonadas (Burbujas): coste ESTIMADO. La receta (super juice) está
  // en el sistema pero faltan precios reales de ácido cítrico/málico/glutamato.
  // Estimación con precios de mercado: super juice ~0,00103 €/ml, ~40 ml/vaso →
  // coste ~0,05 € (son agua carbonatada). Marcado estimado; se afina con precios.
  {
    flag: "bebidas_limonadas_est_v1",
    materias: [ { id: "mat-coc-superjuice-est", nombre: "Super juice cítrico (estimado)", unidad: "ml", categoria: "Bebidas", coste_medio: 0.00103, disponibilidad_actual: 0, ubicacion: "Barra", estimado: true } ],
    actualizaciones: [
      { entity: "productos", id: "prod-agora-limonada-origen", campos: { cantidades_estimadas: true, ingredientes: [ { materia_id: "mat-coc-superjuice-est", cantidad: 40 } ] } },
      { entity: "productos", id: "prod-agora-limonada-equilibrio", campos: { cantidades_estimadas: true, ingredientes: [ { materia_id: "mat-coc-superjuice-est", cantidad: 40 } ] } },
      { entity: "productos", id: "prod-agora-limonada-coleccion", campos: { cantidades_estimadas: true, ingredientes: [ { materia_id: "mat-coc-superjuice-est", cantidad: 40 } ] } },
    ],
  },
  {
    // CRUNCH COLECCIÓN · cambio de proteína (dato de Mónica): antes mortadela
    // (16,5 €/kg, 55 g = 0,91 €); ahora CABEZA DE LOMO (11 €/kg, 40 g = 0,44 €).
    // Ahorro ≈ 0,47 €/sándwich. Se crea la materia y se reescribe el escandallo
    // del Crunch Colección (el producto ACTIVO de la carta, prod-crunch-coleccion).
    flag: "cocina_seed_v14_crunch_lomo",
    materias: [
      { id: "mat-coc-cabeza-lomo", nombre: "Cabeza de lomo", unidad: "g", categoria: "Charcutería", ubicacion: "Cocina", coste_medio: 0.011, pendiente_coste: false },
    ],
    actualizaciones: [
      { entity: "productos", id: "prod-crunch-coleccion", campos: { ingredientes: [
        { materia_id: "mat-coc-pan-centeno", cantidad: 1 }, { materia_id: "mat-coc-cabeza-lomo", cantidad: 40 },
        { materia_id: "mat-coc-burrata", cantidad: 20 }, { materia_id: "mat-coc-rucula", cantidad: 3 },
        { materia_id: "mat-coc-edam", cantidad: 20 }, { materia_id: "mat-coc-mayo-trufa", cantidad: 12 } ] } },
    ],
  },
  {
    // CHAI LATTE · alta como producto nuevo de la carta (PVP 3,50 €, de Mónica).
    // Se crea SIN escandallo todavía: falta el coste real del sirope de chai y la
    // receta (ml de sirope + ml de leche). Mientras, aparece en la carta y el
    // conector de Ágora puede enlazar sus ventas; el food cost se cierra al cargar
    // el escandallo. pendiente_coste marca que su coste aún no es real.
    flag: "cocina_seed_v15_chai_latte",
    productos: [
      { id: "prod-chai-latte", clave: "Chai latte", nombre: "Chai latte", agora_ref: "Chai latte", categoria: "bebida", precio_venta: 3.50, activo: true, ingredientes: [], pendiente_coste: true, descripcion: "Chai latte · pendiente de escandallo (coste del sirope + receta)" },
    ],
  },
  // Unifica la grafía de la categoría: los croissants de cocina estaban como
  // "reposteria" (sin tilde) y el resto como "repostería". Deja una sola.
  {
    flag: "cocina_seed_v16_reposteria_grafia",
    actualizaciones: [
      { entity: "productos", id: "prod-croissant-pistacho", campos: { categoria: "repostería" } },
      { entity: "productos", id: "prod-croissant-jyq", campos: { categoria: "repostería" } },
      { entity: "productos", id: "prod-croissant-dulce-leche", campos: { categoria: "repostería" } },
    ],
  },
  // MATCHA LATTE · un solo producto (decisión de Mónica: manda Ágora). Había dos
  // gemelos idénticos y activos: prod-005 (propio, con su escandallo) y
  // prod-agora-matcha-latte (espejo de Ágora). Para que el duplicado NO reaparezca
  // al sincronizar, se conserva el de Ágora (asegurándole el escandallo) y se archiva
  // el propio. No se pierde nada: el escandallo es el mismo (matcha 2,5 g + leche 180).
  {
    flag: "cocina_matcha_latte_unico_v1",
    actualizaciones: [
      { entity: "productos", id: "prod-agora-matcha-latte", campos: { ingredientes: [ { materia_id: "mat-matcha", cantidad: 2.5 }, { materia_id: "mat-leche-fresca", cantidad: 180 } ] } },
      { entity: "productos", id: "prod-005", campos: { activo: false, archivado_motivo: "duplicado de Matcha latte (manda Ágora)" } },
    ],
  },
  // TANDA 2 de decisiones (auditoría carta↔fichas, dic-2026). Decisiones de la fundadora:
  //  · Dulce equilibrio (Ágora) ≡ Croissant · Pistacho (mismo escandallo exacto):
  //    manda Ágora → se archiva el gemelo propio. (Dulce origen/colección NO tienen
  //    gemelo propio, se quedan como están.)
  //  · Materias viejas duplicadas (solo cuelgan de productos inactivos): archivadas
  //    (archivado:true las oculta del buscador de etiquetas; conviven con las mat-coc-*).
  // NOTA: las erratas "Ices americano" / "MÉXICO DESCAFEINADO" NO se renombran: es como
  // Ágora las exporta y el conector de ventas casa por ese nombre; renombrarlas aquí
  // desligaría las ventas. Se corrigen en Ágora, o con un alias de visualización aparte.
  {
    flag: "cocina_tanda2_decisiones_v1",
    actualizaciones: [
      { entity: "productos", id: "prod-croissant-pistacho", campos: { activo: false, archivado_motivo: "duplicado de Dulce equilibrio (manda Ágora)" } },
      { entity: "materias", id: "mat-001", campos: { archivado: true } },
      { entity: "materias", id: "mat-002", campos: { archivado: true } },
      { entity: "materias", id: "mat-004", campos: { archivado: true } },
      { entity: "materias", id: "mat-005", campos: { archivado: true } },
    ],
  },
  // TANDA 3 de decisiones (auditoría carta↔fichas, dic-2026):
  //  · 4ª limonada (naranja·pomelo·albahaca): se da de alta como producto a 3,00 €
  //    (ya estaba en la carta y tenía receta). Para cobrarla en el TPV, además hay
  //    que darla de alta en Ágora (agora_ref se rellena cuando exista allí).
  //  · Jamón braseado: la fundadora confirma que mat-coc-jamon y mat-coc-jamon-braseado
  //    son la MISMA referencia → un solo maestro. Se conserva mat-coc-jamon-braseado
  //    (lo usan 2 productos), se reapunta Crunch Origen y se archiva mat-coc-jamon.
  {
    flag: "cocina_tanda3_decisiones_v1",
    productos: [
      { id: "prod-agora-limonada-naranja-albahaca", clave: "Limonada naranja pomelo albahaca", nombre: "Limonada naranja pomelo albahaca", categoria: "bebida", precio_venta: 3.00, activo: true, cantidades_estimadas: true, ingredientes: [{ materia_id: "mat-coc-superjuice-est", cantidad: 40 }], descripcion: "Carbonatada · piel de naranja + pomelo · albahaca" },
    ],
    actualizaciones: [
      // Crunch Origen reapuntado al maestro único de jamón braseado (mismo coste, mismo producto).
      { entity: "productos", id: "prod-crunch-origen", campos: { ingredientes: [
        { materia_id: "mat-coc-pan-centeno", cantidad: 1 }, { materia_id: "mat-coc-jamon-braseado", cantidad: 65 },
        { materia_id: "mat-coc-edam", cantidad: 40 }, { materia_id: "mat-coc-payoyo", cantidad: 10 },
        { materia_id: "mat-coc-sal", cantidad: 0.4 }, { materia_id: "mat-coc-pimienta", cantidad: 0.3 }, { materia_id: "mat-coc-aceite", cantidad: 2 } ] } },
      { entity: "materias", id: "mat-coc-jamon", campos: { archivado: true, archivado_motivo: "unificado en mat-coc-jamon-braseado (misma referencia)" } },
    ],
  },
];

// Flags de todos los lotes (para tests y trazabilidad).
const FLAGS = BATCHES.map((b) => b.flag);

// Aplica los lotes pendientes sobre un store (real o inyectado en tests).
function aplicar(store) {
  const cfg = store.readAll("config") || [];
  const hechos = new Set(cfg.filter((c) => c && c.id).map((c) => c.id));
  let insertados = 0, ranAny = false;
  for (const b of BATCHES) {
    if (hechos.has(b.flag)) continue;
    (b.materias || []).forEach((m) => { if (!store.findById("materias", m.id)) { store.insert("materias", { ...m }); insertados++; } });
    (b.recetas || []).forEach((r) => { if (!store.findById("recetas", r.id)) { store.insert("recetas", { ...r, creado_en: new Date().toISOString() }); insertados++; } });
    (b.productos || []).forEach((p) => { if (!store.findById("productos", p.id)) { store.insert("productos", { ...p, creado_en: new Date().toISOString() }); insertados++; } });
    (b.actualizaciones || []).forEach((u) => { if (store.findById(u.entity, u.id)) { store.update(u.entity, u.id, u.campos); insertados++; } });
    store.insert("config", { id: b.flag, hecho: true, fecha: new Date().toISOString() });
    ranAny = true;
  }
  return { ranAny, insertados };
}

async function seedCocina() {
  const store = require("./data-store");
  try {
    const { ranAny, insertados } = aplicar(store);
    if (ranAny) { await store.flush(); console.log(`Seed carta de cocina · ${insertados} registros nuevos.`); }
  } catch (e) {
    console.error("No se pudo sembrar la carta de cocina:", e.message);
  }
}

module.exports = { seedCocina, aplicar, MATERIAS, RECETAS, PRODUCTOS, FLAGS };
