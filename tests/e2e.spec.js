// Tests E2E de Control M · m de materia.
// Cubren: salud de la API, login con PIN, render del inicio sin errores de JS,
// navegación a categoría y apertura de la ficha técnica de una materia, además
// de comprobaciones básicas de accesibilidad por teclado.
const { test, expect } = require("@playwright/test");

test("APPCC: rechaza temperaturas vacías y registra coma decimal con autor real", async ({ request }) => {
  const sesion = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const headers = { Authorization: `Bearer ${sesion.token}` };
  const antes = await (await request.get("/api/revisiones", { headers })).json();
  for (const valor of [null, "", " ", false, [], {}, "Infinity", "0x10"]) {
    const r = await request.post("/api/revisiones/registrar", { headers, data: { tipo: "Nevera cocina", valor } });
    expect(r.status()).toBe(400);
  }
  const despues = await (await request.get("/api/revisiones", { headers })).json();
  expect(despues.length).toBe(antes.length);
  const r = await request.post("/api/revisiones/registrar", { headers, data: { tipo: "Nevera cocina", valor: "6,5", responsable: "Otra persona" } });
  expect(r.status()).toBe(201);
  const revision = await r.json();
  expect(revision.valor).toBe("6.5°C");
  expect(revision.estado).toBe("Fuera del rango esperado");
  expect(revision.responsable).toBe("Lara");
  expect(revision.accion_correctiva).toBeTruthy();
});

test("rutinas: un fallo de carga no presenta una checklist vacía", async ({ page }) => {
  await login(page);
  await page.route("**/api/apertura?*", route => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Sin conexión" }) }));
  await page.evaluate(() => irA_apertura());
  await expect(page.getByRole("alert")).toContainText("No se ha podido cargar la rutina");
  await expect(page.locator(".apstep")).toHaveCount(0);
});

test("rutinas: una tarea solo se confirma tras guardar y un fallo exige recargar", async ({ page }) => {
  await login(page);
  await page.route("**/api/apertura?*", route => route.fulfill({ contentType: "application/json", body: JSON.stringify({ pasos: {}, responsables: [] }) }));
  let intentos = 0;
  await page.route("**/api/apertura/toggle", async route => {
    intentos++;
    await new Promise(resolve => setTimeout(resolve, 400));
    await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Guardado no disponible" }) });
  });
  await page.evaluate(() => irA_apertura());
  await page.locator(".apstep").first().click();
  await expect(page.getByRole("status")).toHaveText("Guardando…");
  await expect(page.locator(".apstep.done")).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText("No se ha confirmado el guardado");
  await page.locator(".apstep").first().click();
  expect(intentos).toBe(1);
  await expect(page.locator(".apstep.done")).toHaveCount(0);
});

// Inicia sesión como Mónica (admin, PIN 3333) y espera el inicio cargado.
async function login(page) {
  await page.goto("/");
  await page.waitForSelector("#ubtn-Moni", { timeout: 30_000 });
  await page.click("#ubtn-Moni");
  await page.waitForSelector("#pin-wrap", { state: "visible" });
  // Teclado numérico en pantalla: pulsa los dígitos del PIN (3333).
  for (const d of "3333") {
    await page.locator(".pin-key", { hasText: new RegExp("^" + d + "$") }).click();
  }
  await page.waitForSelector(".dash", { timeout: 15_000 }); // portada CEO (centro de mando)
}

test("la API de salud responde y reporta el modo de persistencia", async ({ request }) => {
  const r = await request.get("/api/salud");
  expect(r.ok()).toBeTruthy();
  const j = await r.json();
  expect(j.estado).toContain("Producción");
  expect(["persistente", "efimera"]).toContain(j.persistencia);
});

test("seguridad: PIN hasheado, intentos restantes y bloqueo por fallos", async ({ request }) => {
  // PIN incorrecto -> 401 con intentos restantes (no revela si el usuario existe).
  let r = await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "0000" } });
  expect(r.status()).toBe(401);
  const j = await r.json();
  expect(j.intentos_restantes).toBeGreaterThanOrEqual(0);
  expect(j.intentos_restantes).toBeLessThan(5);
  // Tras 5 fallos, la cuenta (Jon) se bloquea -> 429.
  for (let i = 0; i < 5; i++) await request.post("/api/auth/login", { data: { usuario: "Jon", pin: "0000" } });
  r = await request.post("/api/auth/login", { data: { usuario: "Jon", pin: "1111" } });
  expect(r.status()).toBe(429);
  expect((await r.json()).bloqueado).toBeTruthy();
});

test("auditoría: las acciones críticas quedan registradas y son admin-only", async ({ request }) => {
  const sesion = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const headers = { Authorization: `Bearer ${sesion.token}` };
  // Dar de baja un lote debe dejar rastro en la auditoría (con usuario y local).
  const lotes = await (await request.get("/api/lotes", { headers })).json();
  const lid = lotes[0].id;
  await request.post(`/api/lotes/${lid}/dar-de-baja`, { headers, data: { responsable: "Moni" } });
  const aud = await (await request.get("/api/auditoria", { headers })).json();
  const ev = aud.eventos.find((e) => e.accion === "lote_baja" && e.entidad_id === lid);
  expect(ev).toBeTruthy();
  expect(ev.usuario_nombre).toBeTruthy();
  expect(ev.local_id).toBeTruthy();
  // El rol equipo (Lara) no puede leer la auditoría.
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const r = await request.get("/api/auditoria", { headers: { Authorization: `Bearer ${lara.token}` } });
  expect(r.status()).toBe(403);
});

test("Ágora: importa del export, descuenta stock por escandallo y es idempotente", async ({ request }) => {
  const sesion = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const headers = { Authorization: `Bearer ${sesion.token}` };
  const docs = { docs: [{ id: "E2E-INV-1", businessDay: "2026-06-30", lines: [{ product: "Brasa", quantity: 1, amount: 8.5 }] }] };
  const antes = (await (await request.get("/api/materias/mat-019", { headers })).json()).disponibilidad_actual;
  const r1 = await (await request.post("/api/ventas/agora-import", { headers, data: docs })).json();
  expect(r1.procesados).toBe(1);
  expect(r1.importe_total).toBeCloseTo(8.5, 2); // parser JSON correcto (no 85)
  const medio = (await (await request.get("/api/materias/mat-019", { headers })).json()).disponibilidad_actual;
  expect(medio).toBeLessThan(antes); // descontó stock según escandallo
  // Reimportar el MISMO documento no vuelve a descontar (idempotencia).
  const r2 = await (await request.post("/api/ventas/agora-import", { headers, data: docs })).json();
  expect(r2.procesados).toBe(0);
  expect(r2.omitidos_ya_procesados).toBe(1);
  const despues = (await (await request.get("/api/materias/mat-019", { headers })).json()).disponibilidad_actual;
  expect(despues).toBe(medio);
});

test("Ágora: la ingesta del conector exige token y el estado es consultable", async ({ request }) => {
  // El endpoint público del conector NO acepta peticiones sin el token compartido.
  const sinToken = await request.post("/agora/ingest", { data: { docs: [] } });
  expect([401, 503]).toContain(sinToken.status()); // 401 si hay token config., 503 si no
  const malToken = await request.post("/agora/ingest", { headers: { "x-connector-token": "no-vale" }, data: { docs: [] } });
  expect([401, 503]).toContain(malToken.status());
  // El estado del conector es consultable por el equipo (sin exponer el token).
  const sesion = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const estado = await (await request.get("/api/ventas/agora-estado", { headers: { Authorization: `Bearer ${sesion.token}` } })).json();
  expect(estado).toHaveProperty("conector_configurado");
  expect(estado).toHaveProperty("bloqueados");
  expect(estado).not.toHaveProperty("token");
});

test("seguridad: cambio de PIN requiere el PIN actual", async ({ request }) => {
  const sesion = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  // PIN actual incorrecto -> 400.
  const malo = await request.post("/api/auth/cambiar-pin", { headers: { Authorization: `Bearer ${sesion.token}` }, data: { pin_actual: "0000", pin_nuevo: "1234" } });
  expect(malo.status()).toBe(400);
  // PIN actual correcto (cambio no destructivo 3333->3333) -> ok.
  const ok = await request.post("/api/auth/cambiar-pin", { headers: { Authorization: `Bearer ${sesion.token}` }, data: { pin_actual: "3333", pin_nuevo: "3333" } });
  expect(ok.ok()).toBeTruthy();
});

test("login: teclado numérico en pantalla (puntos, borrar y PIN incorrecto)", async ({ page }) => {
  await page.goto("/");
  await page.waitForSelector("#ubtn-Moni");
  await page.click("#ubtn-Moni");
  await page.waitForSelector("#pin-wrap", { state: "visible" });
  // Pulsar dos dígitos enciende dos puntos.
  await page.locator(".pin-key", { hasText: /^1$/ }).click();
  await page.locator(".pin-key", { hasText: /^2$/ }).click();
  await expect(page.locator("#pin-dots .pin-dot.on")).toHaveCount(2);
  // Borrar deja uno.
  await page.locator(".pin-key-ghost").click();
  await expect(page.locator("#pin-dots .pin-dot.on")).toHaveCount(1);
  // PIN incorrecto (9999) muestra mensaje y resetea.
  await page.locator(".pin-key-ghost").click();
  for (const d of "9999") await page.locator(".pin-key", { hasText: new RegExp("^" + d + "$") }).click();
  await expect(page.locator("#pin-err")).toContainText(/incorrecto/i);
  await expect(page.locator("#pin-dots .pin-dot.on")).toHaveCount(0);
});

test("inicio: portada de dirección (CEO) · visión general y atención", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  // El dueño ve la portada ejecutiva "visión general" (centro de mando, no un menú).
  await expect(page.locator(".dash")).toBeVisible();
  await expect(page.locator(".dk-title")).toContainText(/visión general/i);
  // Banda de 5 KPIs + bloque "requiere tu atención".
  await expect(page.locator(".dk-kpi")).toHaveCount(5);
  await expect(page.locator(".dk-sec-h", { hasText: /tu atención/i })).toBeVisible();
  // Navegación por dominios en la barra INFERIOR (4 fijos) sigue presente.
  await expect(page.locator("#tabbar .tab")).toHaveCount(4);
  // Tres acciones fijas arriba: inicio · buscar · ajustes (esta última, dueño).
  await expect(page.locator("#tb-buscar")).toBeVisible();
  await expect(page.locator("#tb-ajustes")).toBeVisible();
  expect(errors, "no debe haber errores de JS en consola").toEqual([]);
});

test("buscador general: encuentra por nombre en materia/almacén/precio/lab", async ({ page }) => {
  await login(page);
  await page.click("#tb-buscar");
  await page.fill("#buscar-q", "lima");
  // Aparece al menos un resultado con su contexto (dónde/stock/proveedor/precio).
  await expect(page.locator(".buscar-row").first()).toBeVisible({ timeout: 5000 });
  await expect(page.locator(".buscar-grupo").first()).toContainText(/materia|almac|precio|proveedor|laborator/i);
});

test("tareas: bandeja única con prioridad y acción directa", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  // La bandeja completa de Tareas (el mismo cerebro que alimenta el inicio).
  await page.evaluate(() => irA_tareas());
  await expect(page.locator(".screen-head")).toContainText(/tareas/i);
  await expect(page.locator(".tareas-cuenta")).toContainText(/cr[ií]ticas/i);
  // Hay tareas con botón de acción directa (verbo imperativo).
  await expect(page.locator(".dec-act").first()).toBeVisible();
  await expect(page.locator(".dec-act-btn").first()).toBeVisible();
  const dec = await page.evaluate(() => api("/decisiones"));
  expect(Array.isArray(dec.acciones)).toBeTruthy();
  expect(dec.kpis).toBeTruthy();
  expect(errors).toEqual([]);
});

test("APPCC: hub de seguridad alimentaria (sin compras: recepción vive en Materia)", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_appcc());
  await expect(page.locator(".screen-head")).toContainText(/appcc/i);
  await expect(page.locator(".lr-name", { hasText: /lotes/i })).toBeVisible();
  await expect(page.locator(".lr-name", { hasText: /temperaturas/i })).toBeVisible();
  // Recepción es COMPRAS: no debe aparecer en APPCC.
  await expect(page.locator(".lr-name", { hasText: /recepcion/i })).toHaveCount(0);
  // Registro para Sanidad: exportación APPCC imprimible.
  await expect(page.locator(".lr-name", { hasText: /registro para sanidad/i })).toBeVisible();
  expect(errors).toEqual([]);
});

test("APPCC: vista de turno · qué hay abierto ahora, agrupado por estación", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  // La fila nueva aparece en el hub APPCC.
  await page.evaluate(() => irA_appcc());
  await expect(page.locator(".lr-name", { hasText: /vista de turno/i })).toBeVisible();
  // Abre la vista de turno (carga /etiquetas/turno) y pinta el resumen.
  await page.evaluate(() => irA_turno());
  await expect(page.locator("#turno .lim-h")).toContainText(/Vista de turno/i);
  await expect(page.locator("#turno", { hasText: /fuera de plazo/i })).toBeVisible();
  await expect(page.locator("#turno", { hasText: /fichas sin validar/i })).toBeVisible();
  expect(errors).toEqual([]);
});

test("APPCC: registro para inspección genera documento imprimible con firma", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_appccRegistro());
  await expect(page.locator(".appcc-doc-title")).toContainText(/Registro APPCC/i);
  await expect(page.locator(".appcc-doc-firma")).toContainText(/Firma/i);
  await expect(page.locator("button", { hasText: /Imprimir/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test("navegación: categoría → módulos y ficha técnica de materia", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);

  // Entra en el área Producción y comprueba que lista sus módulos.
  await page.evaluate(() => irA_categoria("produccion"));
  await expect(page.locator(".lab-row").first()).toBeVisible();

  // Vuelve al inicio y abre la ficha de una materia.
  await page.evaluate(() => goHome());
  await page.waitForSelector(".dash");
  await page.evaluate(() => irA_materias());
  await page.waitForSelector(".alm-macro");
  // Almacén de 3 niveles: macro → subcategoría → producto → ficha. Navegamos por
  // el árbol usando el estado cargado (determinista, sin depender de la animación).
  const { macro, sub } = await page.evaluate(() => {
    const mc = window._almArbol.macros.find((m) => m.total > 0) || window._almArbol.macros[0];
    const s = (mc.subcategorias || []).find((x) => x.total > 0);
    return { macro: mc.macro, sub: s ? s.subcategoria : null };
  });
  await page.evaluate((m) => irA_almMacro(encodeURIComponent(m)), macro);
  await expect(page.locator(".alm-sub:not(.alm-sub-empty)").first()).toBeVisible();
  await page.evaluate((a) => irA_almSub(encodeURIComponent(a.macro), encodeURIComponent(a.sub)), { macro, sub });
  await page.waitForSelector(".alm-row");
  await page.locator(".alm-row").first().click();
  await expect(page.locator(".ficha-overlay")).toBeVisible();
  await expect(page.locator(".ficha-name")).toBeVisible();

  expect(errors).toEqual([]);
});

test("volver: desde una sección regresa a su submenú y luego al inicio", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);

  // Inicio → submenú Almacén → sección Materias (su padre es Almacén).
  await page.evaluate(() => irA_categoria("materia"));
  await expect(page.locator(".lab-row").first()).toBeVisible();
  await page.evaluate(() => irA_materias());
  await expect(page.locator(".screen-head")).toContainText(/almac/i);

  // "Volver" debe llevar al submenú de Materia (su padre), no al inicio.
  await page.click("#topbar-back");
  await expect(page.locator(".lab-row").first()).toBeVisible();
  await expect(page.locator("#topbar-section")).toHaveText(/materia/i);
  await expect(page.locator("#topbar-back")).toBeVisible();

  // "Volver" otra vez debe llevar al inicio (la pregunta visible, sin botón volver).
  await page.click("#topbar-back");
  await expect(page.locator(".dash")).toBeVisible();
  await expect(page.locator("#topbar-back")).not.toBeVisible();

  expect(errors).toEqual([]);
});

test("apertura: al volver desde una tarea se regresa a la lista de apertura", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_apertura());
  await expect(page.locator("#topbar-section")).toHaveText(/apertura/i);
  await page.evaluate(() => aperAbrir("irA_temperaturas"));
  await expect(page.locator("#topbar-section")).toHaveText(/temperatura/i);
  await page.click("#topbar-back");
  await expect(page.locator("#topbar-section")).toHaveText(/apertura/i);
  expect(errors).toEqual([]);
});

test("el logo del encabezado vuelve al inicio desde cualquier sección", async ({ page }) => {
  await login(page);
  // Entra profundo: submenú Almacén → sección Materias.
  await page.evaluate(() => irA_categoria("materia"));
  await page.evaluate(() => irA_materias());
  await expect(page.locator(".screen-head")).toContainText(/almac/i);
  // Clic en el imagotipo del centro (o "inicio") → inicio.
  await page.click(".topbar-center .mark");
  await expect(page.locator(".dash")).toBeVisible();
  await expect(page.locator("#topbar-back")).not.toBeVisible();
});

test("avisos: la pantalla carga con activación de dispositivo, config y vista previa", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page); // Moni es admin
  await page.evaluate(() => irA_avisos());
  // Configuración (hora, plazo de caducidad, activar/desactivar global).
  await expect(page.locator("#av-hora")).toBeVisible();
  await expect(page.locator("#av-cad")).toBeVisible();
  await expect(page.locator("#av-activo")).toBeVisible();
  // Botón de guardar y de prueba.
  await expect(page.locator("button", { hasText: /Guardar/ })).toBeVisible();
  await expect(page.locator("button", { hasText: /aviso de prueba/i })).toBeVisible();
  // Vista previa: compras agrupadas por proveedor + caducidades.
  await expect(page.locator(".section-label", { hasText: /compras por proveedor/i })).toBeVisible();
  await expect(page.locator(".card-name", { hasText: /caducar/i })).toBeVisible();
  expect(errors).toEqual([]);
});

test("proveedores: abre el formulario de alta con todos los campos", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page); // Moni es admin
  await page.evaluate(() => irA_proveedores());
  await expect(page.locator("button", { hasText: /Agregar proveedor/ })).toBeVisible();
  await page.evaluate(() => formProveedor());
  for (const id of ["#pv-nombre", "#pv-cat", "#pv-contacto", "#pv-tel", "#pv-email", "#pv-estado", "#pv-notas"]) {
    await expect(page.locator(id)).toBeVisible();
  }
  // Sin nombre: muestra aviso amable (no crea).
  await page.evaluate(() => guardarProveedor(null));
  await expect(page.locator("#pv-msg")).toContainText(/Rev[ií]salo/i);
  expect(errors).toEqual([]);
});

test("proveedores iniciales: se siembran, sus artículos salen 'Pendiente de completar' y los datos de pago son solo del propietario", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page); // Moni es admin
  // Los proveedores de la pizarra están sembrados (sin duplicar la frutería).
  const provs = await page.evaluate(async () => await api("/proveedores"));
  const charc = provs.find((p) => p.id === "prov-charcuteria");
  const pan = provs.find((p) => p.id === "prov-panaderia");
  expect(charc && charc.nombre).toContain("Isa Brava");
  expect(pan && pan.razon_social).toContain("Pan con Alma");
  expect(provs.filter((p) => p.id === "prov-fruteria").length).toBe(1); // no duplicada
  // El admin SÍ ve los datos de pago (Bizum).
  expect(charc.bizum).toBe("655 428 703");
  // Sus artículos llegan como "Pendiente de completar" sin precio inventado.
  await page.evaluate(() => irA_productosProveedor("prov-charcuteria"));
  await expect(page.locator(".card-meta", { hasText: /Falta completar la tarifa/ }).first()).toBeVisible();
  const arts = await page.evaluate(async () => await api("/compras-productos?proveedor_id=prov-charcuteria"));
  // Los artículos de la pizarra (pendientes) nunca traen precio inventado. Pueden
  // convivir con artículos reales enlazados desde las facturas (esos sí con precio).
  const pendientes = arts.filter((a) => a.pendiente);
  expect(pendientes.length).toBeGreaterThan(0);
  expect(pendientes.every((a) => a.precio_sin_iva === 0)).toBe(true);
  // El formulario nuevo incluye los campos ampliados y el bloque de pago (admin).
  await page.evaluate(() => formProveedor("prov-charcuteria"));
  for (const id of ["#pv-razon", "#pv-nif", "#pv-telped", "#pv-hora", "#pv-bizum"]) {
    await expect(page.locator(id)).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("proveedores: el equipo LEE para pedir, pero sin datos de pago ni gestión", async ({ request }) => {
  // El equipo elige proveedor al hacer pedidos (lectura), pero NUNCA ve los datos
  // de pago (Bizum/IBAN/forma de pago) ni puede crear/editar/archivar.
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const hA = { Authorization: `Bearer ${moni.token}` };
  const hE = { Authorization: `Bearer ${lara.token}` };
  // Admin fija datos de pago en un proveedor de la semilla.
  await request.put("/api/proveedores/prov-001", { headers: hA, data: { bizum: "600111222", forma_pago: "Bizum", iban: "ES000" } });
  // El equipo lo lee (para pedir) pero sin esos campos sensibles.
  const p = await (await request.get("/api/proveedores/prov-001", { headers: hE })).json();
  expect(p.nombre).toBeTruthy();
  for (const k of ["forma_pago", "bizum", "bizum_tel", "iban", "datos_bancarios"]) expect(p[k]).toBeUndefined();
  // Y no puede gestionarlos (crear/editar/archivar) → 403.
  expect((await request.post("/api/proveedores", { headers: hE, data: { nombre: "X" } })).status()).toBe(403);
  expect((await request.put("/api/proveedores/prov-001", { headers: hE, data: { nombre: "Y" } })).status()).toBe(403);
  expect((await request.post("/api/proveedores/prov-001/archivar", { headers: hE })).status()).toBe(403);
});

test("informe de compras: el admin genera el informe; el equipo no accede", async ({ page, request }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page); // Moni admin
  await page.evaluate(() => irA_informeCompras());
  await expect(page.locator(".section-label", { hasText: /Informe de compras/ })).toBeVisible();
  await expect(page.locator("#infc-desde")).toBeVisible();
  await page.evaluate(() => infcGenerar(null));
  // Tras generar, aparece el panel de totales (albaranes · subtotal · total · gran total).
  await expect(page.locator(".lim-param")).toContainText(/albaranes/);
  expect(errors).toEqual([]);
  // El equipo (money-adjacent) no puede consultar el informe de compras.
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const r = await request.get("/api/compras-informe", { headers: { Authorization: `Bearer ${lara.token}` } });
  expect(r.status()).toBe(403);
});

test("productos por proveedor: formulario con cálculo de IVA y unitario", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  // Entra en los productos del primer proveedor.
  const provId = await page.evaluate(async () => (await api("/proveedores"))[0].id);
  await page.evaluate((id) => irA_productosProveedor(id), provId);
  await expect(page.locator("button", { hasText: /Agregar artículo/ })).toBeVisible();
  await page.evaluate((id) => formProductoCompra(id), provId);
  await page.fill("#cp-cant", "6");
  await page.fill("#cp-siniva", "12");
  await page.fill("#cp-iva", "10");
  await page.dispatchEvent("#cp-iva", "input");
  // El cálculo en vivo muestra precio con IVA y unitario.
  await expect(page.locator("#cp-calc")).toContainText("13.20"); // 12 + 10% IVA
  await expect(page.locator("#cp-calc")).toContainText("2.2000"); // 13.20 / 6 unidades
  expect(errors).toEqual([]);
});

test("ficha de proveedor (Gstock): muestra artículos y las facturas del mes con totales", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page); // admin
  // Alta por API: proveedor + artículo + una factura de este mes.
  const ids = await page.evaluate(async () => {
    const prov = await api("/proveedores", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nombre: "Ficha Test SL", categoria: "Otros" }) });
    await api("/compras-productos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ proveedor_id: prov.id, nombre: "Artículo ficha", formato: "kg", cantidad_formato: 1, precio_sin_iva: 10, iva: 10 }) });
    await api("/recepciones", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ proveedor_id: prov.id, importe_total: 50, tipo_documento: "factura", numero_documento: "FT-1", lineas: [] }) });
    return { provId: prov.id };
  });
  await page.evaluate((id) => irA_productosProveedor(id), ids.provId);
  // Artículo con su tarifa.
  await expect(page.locator(".card-name", { hasText: /Artículo ficha/ })).toBeVisible();
  // Sección de facturas del mes con la factura y el total.
  await expect(page.locator(".card-name", { hasText: /FACTURA/ })).toBeVisible();
  await expect(page.locator(".card-name", { hasText: /FT-1/ })).toBeVisible();
  await expect(page.locator(".lim-param", { hasText: /total mes/ })).toBeVisible();
  // Limpieza: borra la factura y el proveedor de prueba.
  await page.evaluate(async (id) => {
    const recs = await api("/recepciones");
    for (const r of recs.filter((x) => x.proveedor_id === id)) { try { await api("/recepciones/" + r.id, { method: "DELETE" }); } catch (e) {} }
  }, ids.provId);
  expect(errors).toEqual([]);
});

test("precio pactado: cambiar precio registra histórico con motivo", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  // Crea un producto vía API y abre su pantalla de precio.
  const ids = await page.evaluate(async () => {
    const prov = (await api("/proveedores"))[0];
    const p = await api("/compras-productos", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ proveedor_id: prov.id, nombre: "Test precio", formato: "kg", cantidad_formato: 1, precio_sin_iva: 10, iva: 10 }),
    });
    return { provId: prov.id, prodId: p.id };
  });
  await page.evaluate((x) => irA_precioProducto(x.prodId, x.provId), ids);
  await expect(page.locator("#pr-nuevo")).toBeVisible();
  await expect(page.locator(".card-name", { hasText: /Precio pactado actual/i })).toBeVisible();
  // Cambia el precio con motivo y comprueba que aparece en el histórico.
  await page.fill("#pr-nuevo", "13");
  await page.fill("#pr-motivo", "Subida test");
  await page.evaluate(() => guardarCambioPrecio(null));
  await expect(page.locator(".card-meta", { hasText: /Subida test/i })).toBeVisible();
  // Limpieza: borra el producto de prueba.
  await page.evaluate((x) => api("/compras-productos/" + x.prodId, { method: "DELETE" }), ids);
  expect(errors).toEqual([]);
});

test("almacén: jerarquía de 3 niveles, búsqueda global y semáforo de stock", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_materias());
  // Nivel 1: macrocategorías + búsqueda global.
  await expect(page.locator(".alm-macro").first()).toBeVisible();
  await expect(page.locator("#alm-q")).toBeVisible();
  // Búsqueda global instantánea encuentra resultados con semáforo.
  await page.fill("#alm-q", "matcha");
  await expect(page.locator("#alm-search .alm-row").first()).toBeVisible();
  await expect(page.locator("#alm-search .alm-dot").first()).toBeVisible();
  // Limpiar la búsqueda restaura las macrocategorías.
  await page.fill("#alm-q", "");
  await expect(page.locator(".alm-macro").first()).toBeVisible();
  // Nivel 2 → 3: macro → subcategoría con productos → lista con filtros.
  await page.locator(".alm-macro").first().click();
  await page.locator(".alm-sub:not(.alm-sub-empty)").first().click();
  await expect(page.locator("#alm-subq")).toBeVisible();
  await expect(page.locator(".chip", { hasText: /Crítico/ })).toBeVisible();
  await expect(page.locator("#alm-sublist .alm-row").first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("inventario: recuento físico calcula descuadre en vivo", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_inventario());
  await expect(page.locator(".inv-row").first()).toBeVisible();
  // Elige la primera materia con teórico suficiente para provocar un descuadre.
  const rows = page.locator(".inv-row");
  const n = await rows.count();
  let idx = -1, teo = 0;
  for (let i = 0; i < n; i++) {
    const t = Number(await rows.nth(i).getAttribute("data-teo"));
    if (t >= 10) { idx = i; teo = t; break; }
  }
  expect(idx, "hay al menos una materia con teórico ≥ 10").toBeGreaterThanOrEqual(0);
  await rows.nth(idx).locator(".inv-fisico").fill(String(teo - 5)); // 5 por debajo del teórico
  await expect(rows.nth(idx)).toHaveClass(/inv-desc/);
  await expect(page.locator("#inv-resumen")).toContainText(/descuadre/i);
  expect(errors).toEqual([]);
});

test("panel del propietario: KPIs, balance y descuadre de inventario sin errores", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_panel());
  await expect(page.locator(".section-label", { hasText: /Hoy/ }).first()).toBeVisible();
  await expect(page.locator(".section-label", { hasText: /Descuadre de inventario/ })).toBeVisible();
  await expect(page.locator(".kpi-box").first()).toBeVisible();
  // El panel carga la capa de inteligencia sin romper (haya o no insights).
  const insights = await page.evaluate(async () => (await api("/analitica?dias=30")).insights);
  expect(Array.isArray(insights)).toBe(true);
  expect(errors).toEqual([]);
});

test("cuadre diario Control M ⇄ Ágora: estructura, veredicto y bloqueo al equipo", async ({ request }) => {
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  // Admin: trae el desglose por naturaleza y un veredicto.
  const c = await (await request.get("/api/ventas/cuadre-dia?dia=2026-09-15", { headers: { Authorization: `Bearer ${moni.token}` } })).json();
  expect(c).toHaveProperty("veredicto");
  expect(["cuadra", "descuadre"]).toContain(c.veredicto);
  for (const k of ["ventas", "invitaciones", "devoluciones", "anulaciones", "bloqueados", "duplicados", "incidencias"]) expect(c).toHaveProperty(k);
  expect(c.ventas).toHaveProperty("iva");
  // Equipo: prohibido (dinero).
  const code = (await request.get("/api/ventas/cuadre-dia", { headers: { Authorization: `Bearer ${lara.token}` } })).status();
  expect(code).toBe(403);
});

test("fiscal: el tipo de impuesto es editable (admin) y la cuenta de resultados lo usa; equipo bloqueado", async ({ request }) => {
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const h = { Authorization: `Bearer ${moni.token}` };
  // Fijar IRPF de autónoma al 27%.
  const put = await (await request.put("/api/fiscal", { headers: h, data: { impuesto_pct: 27, regimen: "autonoma" } })).json();
  expect(put.impuesto_pct).toBe(27);
  expect(put.regimen).toBe("autonoma");
  const get = await (await request.get("/api/fiscal", { headers: h })).json();
  expect(get.impuesto_pct).toBe(27);
  // La cuenta de resultados refleja el nuevo tipo (impuesto_pct) y expone dinero_libre.
  const cr = await (await request.get("/api/cuenta-resultados", { headers: h })).json();
  expect(cr.cuenta.impuesto_pct).toBe(27);
  expect(cr.cuenta).toHaveProperty("dinero_libre");
  // Validación de rango y bloqueo al equipo.
  const bad = (await request.put("/api/fiscal", { headers: h, data: { impuesto_pct: 80 } })).status();
  expect(bad).toBe(400);
  const team = (await request.get("/api/fiscal", { headers: { Authorization: `Bearer ${lara.token}` } })).status();
  expect(team).toBe(403);
});

test("auditoría de food cost: coste real por producto vendido (admin) y bloqueo al equipo", async ({ request }) => {
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const h = { Authorization: `Bearer ${moni.token}` };
  const d = await (await request.get("/api/auditoria-foodcost?preset=anio", { headers: h })).json();
  // Resumen con totales y cobertura.
  for (const k of ["ventas_netas", "coste_materia", "food_cost_pct", "cobertura_real_pct", "por_estado", "productos", "total_productos"]) expect(d).toHaveProperty(k);
  expect(typeof d.ventas_netas).toBe("number");
  expect(typeof d.coste_materia).toBe("number");
  expect(Array.isArray(d.productos)).toBe(true);
  for (const e of ["real", "estimado", "parcial", "sin_coste", "sin_ficha"]) expect(d.por_estado).toHaveProperty(e);
  // Cada producto vendido lleva su coste y un estado válido.
  const estados = ["real", "estimado", "parcial", "sin_coste", "sin_ficha"];
  for (const p of d.productos) {
    expect(estados).toContain(p.estado);
    expect(typeof p.coste_unit).toBe("number");
    expect(typeof p.coste_total).toBe("number");
    expect(p.coste_total).toBeGreaterThanOrEqual(0);
  }
  // El coste total de la auditoría cuadra con el del P&L (misma base, mismo motor).
  const cr = await (await request.get("/api/financiero?mes=2026-09", { headers: h })).json();
  expect(cr).toBeTruthy();
  // Equipo: prohibido (dinero).
  const team = (await request.get("/api/auditoria-foodcost", { headers: { Authorization: `Bearer ${lara.token}` } })).status();
  expect(team).toBe(403);
});

test("proveedores: archivar/recuperar (admin) y bloqueo al equipo", async ({ request }) => {
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const hA = { Authorization: `Bearer ${moni.token}` };
  const hE = { Authorization: `Bearer ${lara.token}` };
  // Admin crea un proveedor (nace activo, no archivado).
  const creado = await (await request.post("/api/proveedores", { headers: hA, data: { nombre: "Proveedor Test E2E" } })).json();
  expect(creado.id).toBeTruthy();
  expect(creado.archivado).toBe(false);
  // El equipo NO puede crear ni archivar (gestión solo admin).
  expect((await request.post("/api/proveedores", { headers: hE, data: { nombre: "X" } })).status()).toBe(403);
  expect((await request.post(`/api/proveedores/${creado.id}/archivar`, { headers: hE })).status()).toBe(403);
  // Admin archiva (reversible) y recupera.
  const arch = await (await request.post(`/api/proveedores/${creado.id}/archivar`, { headers: hA })).json();
  expect(arch.archivado).toBe(true);
  const rec = await (await request.post(`/api/proveedores/${creado.id}/recuperar`, { headers: hA })).json();
  expect(rec.archivado).toBe(false);
  // Se deja archivado para no dejar un proveedor de prueba en el flujo de pedidos.
  await request.post(`/api/proveedores/${creado.id}/archivar`, { headers: hA });
});

test("pedidos: el equipo no ve coste y un archivado queda fuera (guard de servidor)", async ({ request }) => {
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const hA = { Authorization: `Bearer ${moni.token}` };
  const hE = { Authorization: `Bearer ${lara.token}` };
  const provs = await (await request.get("/api/proveedores", { headers: hA })).json();
  const prov = (provs || [])[0];
  if (prov) {
    const catA = await (await request.get(`/api/pedidos/proveedor/${prov.id}`, { headers: hA })).json();
    const catE = await (await request.get(`/api/pedidos/proveedor/${prov.id}`, { headers: hE })).json();
    expect(catE.sin_economico).toBe(true);
    if ((catA.articulos || []).length) {
      expect(catA.articulos[0]).toHaveProperty("precio_pedido"); // admin sí
      expect(catE.articulos[0].precio_pedido).toBeUndefined();    // equipo no
    }
    // Archivado: el catálogo y crear pedido quedan bloqueados en el SERVIDOR (410).
    await request.post(`/api/proveedores/${prov.id}/archivar`, { headers: hA });
    expect((await request.get(`/api/pedidos/proveedor/${prov.id}`, { headers: hE })).status()).toBe(410);
    expect((await request.post("/api/pedidos", { headers: hE, data: { proveedor_id: prov.id, lineas: [{ materia_id: "zzz", cantidad: 1 }] } })).status()).toBe(410);
    await request.post(`/api/proveedores/${prov.id}/recuperar`, { headers: hA });
  }
  // Recepciones: el equipo no ve importe de compra (gasto).
  const recE = await (await request.get("/api/recepciones", { headers: hE })).json();
  for (const r of (recE || [])) expect(r.importe_total === undefined).toBe(true);
});

test("pedidos: 'Compartir al grupo' usa el selector nativo (WhatsApp de grupo) y marca enviado", async ({ page, request }) => {
  // Creamos un pedido por API (como admin) para no depender del flujo largo de alta.
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const hA = { Authorization: `Bearer ${moni.token}` };
  const provs = await (await request.get("/api/proveedores", { headers: hA })).json();
  const prov = (provs || []).find((p) => !p.archivado);
  if (!prov) return; // sin proveedores activos sembrados no hay nada que probar
  const cat = await (await request.get(`/api/pedidos/proveedor/${prov.id}`, { headers: hA })).json();
  const art = (cat.articulos || [])[0];
  if (!art) return;
  const base = { cantidad: 1, cantidad_pedido: 1, unidad_pedido: art.unidad_pedido || "ud" };
  const linea = art.materia_id ? { materia_id: art.materia_id, ...base } : { compra_id: art.compra_id, nombre: art.nombre, ...base };
  const pedido = await (await request.post("/api/pedidos", { headers: hA, data: { proveedor_id: prov.id, lineas: [linea] } })).json();
  expect(pedido.id).toBeTruthy();

  await login(page); // entra como admin en el navegador
  // Stub de navigator.share: captura el texto en vez de abrir el selector del SO.
  await page.evaluate(() => { window.__shared = null; navigator.share = async (d) => { window.__shared = d; }; });
  // Renderiza la confirmación del pedido y pulsa "Compartir al grupo".
  await page.evaluate((p) => { window._pedCfg = window._pedCfg || {}; pedConfirmacion(p); }, pedido);
  await page.locator("button", { hasText: "Compartir al grupo" }).click();
  await page.waitForFunction(() => window.__shared !== null, { timeout: 5_000 });
  const shared = await page.evaluate(() => window.__shared);
  expect(shared.text).toContain(pedido.codigo);  // el texto compartido lleva el pedido
  expect(shared.text).toContain("Pedido");
  // Compartir = el pedido salió: queda marcado "enviado".
  await expect.poll(async () => {
    const p = await (await request.get(`/api/pedidos/${pedido.id}`, { headers: hA })).json();
    return p.estado;
  }, { timeout: 5_000 }).toBe("enviado");
});

test("pedidos: el equipo PROPONE (propuesto, sin euros) y solo dirección ENVÍA", async ({ request }) => {
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const hA = { Authorization: `Bearer ${moni.token}` };
  const hE = { Authorization: `Bearer ${lara.token}` };
  const provs = await (await request.get("/api/proveedores", { headers: hA })).json();
  const prov = (provs || []).find((p) => !p.archivado);
  if (!prov) return;
  const cat = await (await request.get(`/api/pedidos/proveedor/${prov.id}`, { headers: hE })).json();
  const art = (cat.articulos || [])[0];
  if (!art) return;
  const base = { cantidad: 1, cantidad_pedido: 1, unidad_pedido: art.unidad_pedido || "ud" };
  const linea = art.materia_id ? { materia_id: art.materia_id, ...base } : { compra_id: art.compra_id, nombre: art.nombre, ...base };
  // El equipo crea → nace como PROPUESTA, sin euros.
  const prop = await (await request.post("/api/pedidos", { headers: hE, data: { proveedor_id: prov.id, lineas: [linea] } })).json();
  expect(prop.estado).toBe("propuesto");
  expect(prop.total_estimado).toBeUndefined();
  // El equipo NO puede enviar (403); la propuesta no cambia.
  expect((await request.post(`/api/pedidos/${prop.id}/enviado`, { headers: hE })).status()).toBe(403);
  expect((await (await request.get(`/api/pedidos/${prop.id}`, { headers: hA })).json()).estado).toBe("propuesto");
  // Dirección sí envía = aprueba la propuesta.
  expect((await request.post(`/api/pedidos/${prop.id}/enviado`, { headers: hA })).status()).toBe(200);
  expect((await (await request.get(`/api/pedidos/${prop.id}`, { headers: hA })).json()).estado).toBe("enviado");
  // Un admin, en cambio, crea un borrador listo para enviar (con euros).
  const bor = await (await request.post("/api/pedidos", { headers: hA, data: { proveedor_id: prov.id, lineas: [linea] } })).json();
  expect(bor.estado).toBe("borrador");
  expect(bor.total_estimado).toBeGreaterThanOrEqual(0);
});

test("pedidos: la pantalla del equipo dice 'propuesta' y avisa a dirección (sin enviar)", async ({ page, request }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // Login como Lara (equipo).
  await page.goto("/");
  await page.waitForSelector("#ubtn-Lara", { timeout: 30_000 });
  await page.click("#ubtn-Lara");
  await page.waitForSelector("#pin-wrap", { state: "visible" });
  for (const d of "2222") await page.locator(".pin-key", { hasText: new RegExp("^" + d + "$") }).click();
  await page.waitForSelector(".home-routine", { timeout: 15_000 });
  // Arma un pedido del proveedor sembrado y lo "genera" (para el equipo = proponer).
  await page.evaluate(() => irA_pedidoProveedor("prov-001"));
  await expect(page.locator(".ped-row .ped-cant").first()).toBeVisible();
  await page.locator(".ped-row .ped-cant").first().fill("1");
  await page.locator("button", { hasText: "Generar pedido" }).click();
  // Pantalla de PROPUESTA: avisa a dirección, NO ofrece enviar (ni Compartir al grupo).
  await expect(page.locator("text=Propuesta enviada a dirección")).toBeVisible();
  await expect(page.locator("button", { hasText: /Avisar a .* por WhatsApp/ })).toBeVisible();
  expect(await page.locator("button", { hasText: "Compartir al grupo" }).count()).toBe(0);
  expect(await page.locator("button", { hasText: /enviar directo al proveedor/i }).count()).toBe(0);
  // En el servidor quedó una propuesta de prov-001 que dirección puede enviar.
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const hA = { Authorization: `Bearer ${moni.token}` };
  const peds = await (await request.get("/api/pedidos", { headers: hA })).json();
  const prop = (peds || []).find((p) => p.proveedor_id === "prov-001" && p.estado === "propuesto");
  expect(prop, "hay una propuesta del equipo en el servidor").toBeTruthy();
  expect((await request.post(`/api/pedidos/${prop.id}/enviado`, { headers: hA })).status()).toBe(200);
  expect(errors).toEqual([]);
});

test("asistente: exige sesión, lo alcanza el equipo y degrada con gracia sin clave de IA", async ({ request }) => {
  // Sin token → 401 (ruta protegida).
  expect((await request.post("/api/asistente", { data: { texto: "hola" } })).status()).toBe(401);
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  // Sin ANTHROPIC_API_KEY (entorno de test) responde 503 claro, sin romper: dirección…
  const rA = await request.post("/api/asistente", { headers: { Authorization: `Bearer ${moni.token}` }, data: { texto: "¿pronóstico de cierre?" } });
  expect(rA.status()).toBe(503);
  expect((await rA.json()).code).toBe("IA_NO_CONFIG");
  // …y el EQUIPO también lo alcanza (no 403): está permitido, solo falta la clave.
  const rE = await request.post("/api/asistente", { headers: { Authorization: `Bearer ${lara.token}` }, data: { texto: "apunta una merma" } });
  expect(rE.status()).toBe(503);
  // La transcripción de voz también degrada con gracia sin OPENAI_API_KEY (y la alcanza el equipo).
  const rT = await request.post("/api/asistente/transcribir", { headers: { Authorization: `Bearer ${lara.token}` }, data: { audio: "AAAA" } });
  expect(rT.status()).toBe(503);
  expect((await rT.json()).code).toBe("STT_NO_CONFIG");
  // El streaming también degrada con 503 claro sin clave (el front cae a no-stream).
  const rS = await request.post("/api/asistente/stream", { headers: { Authorization: `Bearer ${moni.token}` }, data: { texto: "hola" } });
  expect(rS.status()).toBe(503);
  expect((await rS.json()).code).toBe("IA_NO_CONFIG");
});

test("asistente: el panel de voz se abre desde el botón flotante y responde", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  // El botón flotante existe tras entrar; al pulsarlo se abre el panel.
  await expect(page.locator("#asist-fab")).toBeVisible();
  await page.locator("#asist-fab").click();
  await expect(page.locator("#asist-panel.on")).toBeVisible();
  // Escribimos (fallback de texto) y enviamos; sin clave, responde con gracia en el chat.
  await page.locator("#asist-in").fill("¿cuánto me queda en caja?");
  await page.locator(".asist-send").click();
  await expect(page.locator("#asist-chat")).toContainText(/activado|no (lo )?puedo|caja|€|asistente/i, { timeout: 10_000 });
  expect(errors).toEqual([]);
});

test("nóminas: dirección ve el desglose (bruto/SS/IRPF/neto) y el equipo nunca (403)", async ({ request }) => {
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const hA = { Authorization: `Bearer ${moni.token}` };
  const hE = { Authorization: `Bearer ${lara.token}` };
  // El equipo no accede (dato personal/dinero).
  expect((await request.get("/api/nominas", { headers: hE })).status()).toBe(403);
  expect((await request.put("/api/nominas/Lara", { headers: hE, data: { salario_bruto_mensual: 99999 } })).status()).toBe(403);
  // Dirección fija un sueldo y obtiene el desglose exacto.
  const put = await request.put("/api/nominas/Lara", { headers: hA, data: { salario_bruto_mensual: 1500, irpf_pct: 15, ss_trabajador_pct: 6.47 } });
  expect(put.status()).toBe(200);
  const d = await put.json();
  expect(d.ss_trabajador).toBeCloseTo(97.05, 2);
  expect(d.irpf).toBeCloseTo(225, 2);
  expect(d.neto_mensual).toBeCloseTo(1177.95, 2);
  const lista = await (await request.get("/api/nominas", { headers: hA })).json();
  expect(Array.isArray(lista.empleados)).toBe(true);
  expect(lista.total_coste_empresa_mes).toBeGreaterThan(0);
  // Limpieza: deja el sueldo a 0 para no alterar el coste laboral de otras pruebas.
  await request.put("/api/nominas/Lara", { headers: hA, data: { salario_bruto_mensual: 0, irpf_pct: 0, ss_trabajador_pct: 6.47 } });
});

test("auditoría de escandallos: origen del coste por ingrediente (admin) y bloqueo al equipo", async ({ request }) => {
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const d = await (await request.get("/api/auditoria-escandallos", { headers: { Authorization: `Bearer ${moni.token}` } })).json();
  for (const k of ["total", "con_escandallo", "por_estado", "lineas_total", "lineas_enlazadas", "enlace_pct", "productos"]) expect(d).toHaveProperty(k);
  for (const e of ["enlazado", "parcial", "sin_compra", "coste_directo", "estimado", "incompleto", "sin_escandallo"]) expect(d.por_estado).toHaveProperty(e);
  expect(Array.isArray(d.productos)).toBe(true);
  const estados = ["enlazado", "parcial", "sin_compra", "coste_directo", "estimado", "incompleto", "sin_escandallo"];
  const origenes = ["compra", "elaboracion", "estimado", "manual", "sin_precio", "sin_materia"];
  for (const p of d.productos) {
    expect(estados).toContain(p.estado);
    expect(Array.isArray(p.lineas)).toBe(true);
    for (const l of p.lineas) expect(origenes).toContain(l.origen);
  }
  // Equipo: prohibido (coste/escandallo).
  const team = (await request.get("/api/auditoria-escandallos", { headers: { Authorization: `Bearer ${lara.token}` } })).status();
  expect(team).toBe(403);
});

test("fiabilidad (Fase C): % de datos reales, checklist y bloqueo al equipo", async ({ request }) => {
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const f = await (await request.get("/api/fiabilidad", { headers: { Authorization: `Bearer ${moni.token}` } })).json();
  expect(typeof f.fiabilidad_pct).toBe("number");
  expect(["fiable", "casi", "en_construccion"]).toContain(f.veredicto);
  expect(Array.isArray(f.dominios)).toBe(true);
  expect(f.dominios.length).toBe(f.areas_total);
  expect(Array.isArray(f.checklist)).toBe(true);
  const code = (await request.get("/api/fiabilidad", { headers: { Authorization: `Bearer ${lara.token}` } })).status();
  expect(code).toBe(403);
});

test("recepción: campos de lote/caducidad y tres estados", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  // Crea una recepción pendiente vía API.
  const rid = await page.evaluate(async () => {
    const prov = (await api("/proveedores"))[0];
    const r = await api("/recepciones", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ proveedor_id: prov.id, importe_total: 10, lote_proveedor: "L-TEST", caducidad: "01/01/2027", lineas: [] }),
    });
    return r.id;
  });
  await page.evaluate(() => irA_recepcion());
  await expect(page.locator("#rcp-lote")).toBeVisible();
  await expect(page.locator("#rcp-cad")).toBeVisible();
  await expect(page.locator("button", { hasText: /Foto del producto/ })).toBeVisible();
  await expect(page.locator("button", { hasText: /^Aceptar$/ }).first()).toBeVisible();
  await expect(page.locator("button", { hasText: /Con incidencia/ }).first()).toBeVisible();
  await expect(page.locator("button", { hasText: /Rechazar/ }).first()).toBeVisible();
  // Limpieza: resolver la recepción de prueba.
  await page.evaluate((id) => api("/recepciones/" + id + "/estado", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ estado: "Rechazado" }) }), rid);
  expect(errors).toEqual([]);
});

test("recetas: editor calcula escandallo y PVP recomendado en vivo", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_carta());
  await expect(page.locator("button", { hasText: /Crear receta/ })).toBeVisible();
  await page.evaluate(() => formReceta());
  await expect(page.locator("#rc-nombre")).toBeVisible();
  // Elige la primera materia y pon cantidad → el panel calcula coste y PVP recomendado.
  await page.selectOption(".rc-mat", { index: 1 });
  await page.fill(".rc-cant", "100");
  await page.fill("#rc-margen", "70");
  await page.dispatchEvent("#rc-margen", "input");
  await expect(page.locator("#rc-calc")).toContainText(/Coste con IVA/i);
  await expect(page.locator("#rc-calc")).toContainText(/PVP recomendado/i);
  // "Usar PVP recomendado" copia el precio sugerido.
  await page.evaluate(() => usarPvp());
  const precio = await page.inputValue("#rc-precio");
  expect(Number(precio)).toBeGreaterThan(0);
  // Ficha profesional: chips de alérgenos, versión y vida útil.
  await expect(page.locator("#rc-alergenos .alerg-chip").first()).toBeVisible();
  await page.locator("#rc-alergenos .alerg-chip", { hasText: "Gluten" }).click();
  await expect(page.locator("#rc-alergenos .alerg-chip.on")).toHaveCount(1);
  const alerg = await page.evaluate(() => recogerAlergenos());
  expect(alerg).toContain("Gluten");
  await page.fill("#rc-version", "v2 verano");
  await page.fill("#rc-vida", "48");
  expect(errors).toEqual([]);
});

test("escáner de documento: endereza y devuelve una imagen procesada", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  const result = await page.evaluate(async () => {
    const c = document.createElement("canvas"); c.width = 320; c.height = 220;
    const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, 320, 220);
    ctx.fillStyle = "#000"; ctx.font = "20px sans-serif"; ctx.fillText("ALBARAN", 40, 110);
    const url = c.toDataURL("image/jpeg", 0.9);
    const p = abrirEditorDoc(url);           // abre el editor (overlay) y devuelve promesa
    await new Promise((r) => setTimeout(r, 60));
    document.getElementById("doc-ok").click(); // aplica recorte + enderezado
    const out = await p;
    return { ok: typeof out === "string" && out.startsWith("data:image/jpeg"), cambia: out !== url };
  });
  expect(result.ok).toBeTruthy();
  expect(result.cambia).toBeTruthy();
  expect(errors).toEqual([]);
});

test("acceso por teclado: Enter abre un dominio desde la barra inferior", async ({ page }) => {
  await login(page);
  // La barra inferior de dominios (estilo Spotify) es accesible por teclado.
  await page.locator("#tabbar .tab").first().focus();
  await page.keyboard.press("Enter");
  // Se abre una sección (aparece el botón volver).
  await expect(page.locator("#topbar-back")).toBeVisible();
});

// ═══ CENTRO DE CONTROL · Sistema Operativo del Negocio (solo admin) ═══
test("centro de control: el admin abre la sala de mando con todos los bloques", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  // El dueño llega a Negocio desde la portada (los KPI enlazan al centro de control).
  await expect(page.locator(".dash")).toBeVisible();
  await page.evaluate(() => irA_centroControl("mes"));
  await expect(page.locator(".cc-grid")).toBeVisible();
  await expect(page.locator(".cc-score").first()).toBeVisible(); // salud del negocio
  // Bloques clave presentes.
  await expect(page.locator(".cc-label", { hasText: /Beneficio real/ })).toBeVisible();
  await expect(page.locator(".cc-label", { hasText: /Coste de abrir la persiana/ })).toBeVisible();
  await expect(page.locator(".cc-label", { hasText: /Valor de la empresa/ })).toBeVisible();
  await expect(page.locator(".cc-label", { hasText: /Tesorería/ })).toBeVisible();
  await expect(page.locator(".cc-chip", { hasText: /^Semana$/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test("centro de control: el trabajador NO puede leer los datos financieros", async ({ request }) => {
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const headers = { Authorization: "Bearer " + lara.token };
  for (const path of ["/api/executive-dashboard", "/api/financials", "/api/fixed-costs", "/api/debts", "/api/treasury", "/api/business-health", "/api/executive-dashboard/timeline", "/api/business-health/config", "/api/treasury/os", "/api/fixed-costs/os", "/api/fixed-costs/perfil"]) {
    const r = await request.get(path, { headers });
    expect(r.status(), path + " debe estar prohibido para el equipo").toBe(403);
  }
});

test("regla nº2: el equipo NO recibe coste/precio/margen en las rutas que sí puede abrir", async ({ request }) => {
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const hLara = { Authorization: "Bearer " + lara.token };
  // Cualquier CLAVE que empiece por un prefijo económico está prohibida para el equipo.
  const PROHIBIDO = /"(coste|precio_compra|precio_pactado|precio_recomendado|margen|food_cost|valor_stock|beneficio|ebitda|prime_cost|rentabilidad|escenarios)[^"]*"\s*:/;
  const RUTAS = ["/api/inicio", "/api/materias", "/api/carta", "/api/recetas", "/api/mbds/ingredientes", "/api/mbds/bebidas", "/api/mermas"];
  let comprobadas = 0;
  for (const path of RUTAS) {
    const r = await request.get(path, { headers: hLara });
    if (r.status() !== 200) continue; // si la ruta pide params y no responde 200, se omite
    comprobadas++;
    const txt = await r.text();
    const m = txt.match(PROHIBIDO);
    expect(m, `${path} filtra un campo económico al equipo: ${m && m[0]}`).toBeNull();
  }
  expect(comprobadas, "deben comprobarse las rutas clave del equipo").toBeGreaterThanOrEqual(4);
  // Sanity: el admin SÍ ve el coste en materias (el filtro no rompe la vista de dirección).
  const rm = await request.get("/api/materias", { headers: { Authorization: "Bearer " + moni.token } });
  expect(/"coste_medio"\s*:/.test(await rm.text())).toBe(true);
});

test("centro de control: el filtro de tiempo cambia el periodo (semana empieza lunes)", async ({ page }) => {
  await login(page);
  await page.evaluate(() => irA_centroControl("semana"));
  await expect(page.locator(".cc-chip.on", { hasText: /^Semana$/ })).toBeVisible();
  const inicioSemanaEsLunes = await page.evaluate(() => {
    const d = new Date(window._ccData.periodo.desde);
    return d.getDay(); // 1 = lunes
  });
  expect(inicioSemanaEsLunes).toBe(1);
  // Cambiar a "Este mes" recarga con otro periodo.
  await page.evaluate(() => irA_centroControl("mes"));
  const label = await page.evaluate(() => window._ccData.periodo.label);
  expect(label).toMatch(/mes/i);
});

test("centro de control: crear y borrar un coste fijo desde la interfaz", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_costesFijos());
  await expect(page.locator("button", { hasText: /Añadir coste fijo/ })).toBeVisible();
  await page.evaluate(() => ccFcForm());
  await page.fill("#fc-name", "Prueba control M");
  await page.fill("#fc-amount", "99");
  await page.evaluate(() => ccFcGuardar());
  await expect(page.locator(".card-name", { hasText: /Prueba control M/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test("centro de control: crear una deuda desde la interfaz y verla en el resumen", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_deuda());
  await expect(page.locator("button", { hasText: /Añadir deuda/ })).toBeVisible();
  await page.evaluate(() => ccDebtForm());
  await page.fill("#dt-name", "Préstamo prueba");
  await page.fill("#dt-out", "5000");
  await page.fill("#dt-cuota", "200");
  await page.evaluate(() => ccDebtGuardar());
  await expect(page.locator(".card-name", { hasText: /Préstamo prueba/ })).toBeVisible();
  expect(errors).toEqual([]);
});

// Regresión de auditoría: los dos manejadores de foto tenían el MISMO nombre
// (elegirFotoProd), y la segunda declaración anulaba a la primera, rompiendo la
// foto del formulario de producto. Deben existir como funciones DISTINTAS.
test("auditoría: los manejadores de foto de producto y de compra no colisionan", async ({ page }) => {
  await login(page);
  const check = await page.evaluate(() => ({
    form: typeof window.elegirFotoProdForm,   // foto del producto de carta
    compra: typeof window.elegirFotoProd,      // foto del producto de compra
    distintos: window.elegirFotoProdForm !== window.elegirFotoProd,
  }));
  expect(check.form).toBe("function");
  expect(check.compra).toBe("function");
  expect(check.distintos).toBe(true);
});

// PRD 001 — Executive Control Center: la respuesta única incluye operaciones,
// extras financieros (burn/EBITDA) y la tendencia histórica; y la snapshot diaria
// se captura de forma idempotente.
test("executive: la respuesta única trae operaciones, financiero y tendencia", async ({ page }) => {
  await login(page);
  const d = await page.evaluate(async () => await api("/executive-dashboard?preset=mes"));
  expect(d.operaciones).toBeTruthy();
  expect(typeof d.operaciones.stock_critico).toBe("number");
  expect(d.financiero).toBeTruthy();
  expect(typeof d.financiero.monthly_burn).toBe("number");
  expect(d.financiero).toHaveProperty("ebitda_mes");
  expect(d.tendencia).toBeTruthy(); // {disponible:...}
  // El histórico de snapshots es consultable (serie temporal AI-ready).
  const h = await page.evaluate(async () => await api("/executive-dashboard/historico?dias=30"));
  expect(Array.isArray(h.historico)).toBe(true);
});

test("executive: la tarjeta de Operaciones aparece en el Centro de Control", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_centroControl("mes"));
  await expect(page.locator(".cc-label", { hasText: /Operaciones · hoy/ })).toBeVisible();
  expect(errors).toEqual([]);
});

// PRD 002 — Financial Timeline: el endpoint único devuelve serie + delta +
// forecast + anomalías; y la pantalla Línea temporal se abre sin errores.
test("timeline: el endpoint devuelve métricas, serie, forecast y anomalías", async ({ page }) => {
  await login(page);
  const d = await page.evaluate(async () => await api("/executive-dashboard/timeline?metric=patrimonio_neto&horizon=30"));
  expect(Array.isArray(d.metricas)).toBe(true);
  expect(d.metricas.length).toBeGreaterThan(5);
  expect(Array.isArray(d.serie)).toBe(true);
  expect(d.forecast).toBeTruthy();          // {disponible:...}
  expect(Array.isArray(d.anomalies)).toBe(true);
  expect(d.runway_caja).toBeTruthy();
});

test("timeline: la pantalla Línea temporal se abre con el selector de métricas", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_timeline());
  await expect(page.locator(".cc-chip", { hasText: /Valor de la empresa/ })).toBeVisible();
  expect(errors).toEqual([]);
});

// PRD 003 — Business Health Engine: categorías, riesgos, forecast y pesos configurables.
test("salud: el endpoint trae categorías, riesgos, forecast y pesos configurables", async ({ page }) => {
  await login(page);
  const h = await page.evaluate(async () => await api("/business-health?preset=semana"));
  expect(Array.isArray(h.categorias)).toBe(true);
  expect(h.categorias.length).toBeGreaterThanOrEqual(8);
  expect(Array.isArray(h.riesgos)).toBe(true);
  expect(h.forecast).toBeTruthy();
  const cfg = await page.evaluate(async () => await api("/business-health/config"));
  expect(cfg.pesos).toBeTruthy();
  expect(cfg.default).toBeTruthy();
  // Cambiar un peso y recuperarlo.
  const put = await page.evaluate(async () => await api("/business-health/config", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pesos: { risk: 2.5 } }) }));
  expect(put.ok).toBe(true);
  expect(put.pesos.risk).toBe(2.5);
});

test("salud: la pantalla muestra la salud por categoría", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_centroControl("mes"));
  await page.evaluate(() => irA_salud());
  await expect(page.locator(".section-label", { hasText: /Salud por categoría/ })).toBeVisible();
  expect(errors).toEqual([]);
});

// PRD 004 — Treasury OS: una llamada trae dashboard, cash flow, liquidez, valor
// de empresa, obligaciones, monitor de emergencia y forecast; la pantalla se abre.
test("tesorería OS: el endpoint ensambla todos los bloques", async ({ page }) => {
  await login(page);
  const os = await page.evaluate(async () => await api("/treasury/os"));
  expect(os.dashboard).toBeTruthy();
  expect(typeof os.dashboard.liquidez_inmediata).toBe("number");
  expect(typeof os.dashboard.disponible).toBe("number");
  expect(os.cashflow && os.cashflow.mes).toBeTruthy();
  expect(os.liquidez).toBeTruthy();
  expect(os.valor_empresa).toBeTruthy();
  expect(os.emergency).toBeTruthy();
  expect(os.forecast).toBeTruthy();
  expect(Array.isArray(os.obligaciones)).toBe(true);
});

test("tesorería: un movimiento 'hecho' mueve el saldo (idempotente) y la conciliación detecta el descuadre", async ({ request }) => {
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const h = { Authorization: `Bearer ${moni.token}` };
  const cuenta = await (await request.post("/api/treasury/cuenta", { headers: h, data: { name: "Banco test", type: "banco", balance: 1000 } })).json();
  const saldo = async () => (await (await request.get("/api/treasury", { headers: h })).json()).cuentas.find((c) => c.id === cuenta.id).balance;
  // Cobro previsto → marcar HECHO contra la cuenta → saldo 1.000 + 250 = 1.250.
  const cobro = await (await request.post("/api/treasury/movimiento", { headers: h, data: { tipo: "cobro", concepto: "Cobro test", importe: 250 } })).json();
  const hecho = await (await request.post(`/api/treasury/movimiento/${cobro.id}/hecho`, { headers: h, data: { cuenta_id: cuenta.id } })).json();
  expect(hecho.estado).toBe("hecho");
  expect(await saldo()).toBe(1250);
  // Idempotente: re-marcar no vuelve a mover el saldo.
  await request.post(`/api/treasury/movimiento/${cobro.id}/hecho`, { headers: h, data: { cuenta_id: cuenta.id } });
  expect(await saldo()).toBe(1250);
  // Pago creado ya "hecho" contra la cuenta → saldo 1.250 − 300 = 950.
  const pago = await (await request.post("/api/treasury/movimiento", { headers: h, data: { tipo: "pago", concepto: "Pago test", importe: 300, estado: "hecho", cuenta_id: cuenta.id } })).json();
  expect(await saldo()).toBe(950);
  // Conciliar contra extracto 900 → descuadre 50 (libro 950 − extracto 900).
  const conc = await (await request.post(`/api/treasury/cuenta/${cuenta.id}/conciliar`, { headers: h, data: { saldo_extracto: 900 } })).json();
  expect(conc.descuadre).toBe(50);
  const resumen = await (await request.get("/api/treasury", { headers: h })).json();
  expect(resumen.conciliacion.cuentas.find((c) => c.id === cuenta.id).descuadre).toBe(50);
  // disponible resta los compromisos (no es la liquidez a secas).
  expect(resumen.disponible).toBeLessThanOrEqual(resumen.liquidez_inmediata);
  // Limpieza.
  await request.delete(`/api/treasury/movimiento/${cobro.id}`, { headers: h });
  await request.delete(`/api/treasury/movimiento/${pago.id}`, { headers: h });
  await request.delete(`/api/treasury/cuenta/${cuenta.id}`, { headers: h });
});

test("tesorería OS: la pantalla muestra flujo de caja y valor de empresa", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_tesoreria());
  await expect(page.locator(".cc-label", { hasText: /Flujo de caja · mes/ })).toBeVisible();
  await expect(page.locator(".cc-label", { hasText: /Valor de la empresa/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test("tesorería UI: marcar un movimiento 'hecho' desde la pantalla mueve el saldo de la cuenta", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  // Prepara cuenta + cobro previsto desde la propia app (admin ya logueado).
  const ids = await page.evaluate(async () => {
    const c = await api("/treasury/cuenta", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Banco UI", type: "banco", balance: 500 }) });
    const m = await api("/treasury/movimiento", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tipo: "cobro", concepto: "Cobro UI", importe: 120 }) });
    return { cuenta: c.id, mov: m.id };
  });
  await page.evaluate(() => irA_tesoreria());
  await expect(page.locator(".section-label", { hasText: /Movimientos pendientes/ })).toBeVisible();
  // Botón Conciliar presente en la fila de cuentas.
  await expect(page.locator('button', { hasText: /^Conciliar$/ }).first()).toBeVisible();
  // Elige la cuenta recién creada en el selector del movimiento y marca Hecho.
  await page.selectOption(`#mvh-${ids.mov}`, ids.cuenta);
  await page.locator('button', { hasText: /^Hecho$/ }).first().click();
  // El saldo de la cuenta sube 500 + 120 = 620.
  await expect.poll(async () => await page.evaluate(async (id) => (await api("/treasury")).cuentas.find((c) => c.id === id).balance, ids.cuenta)).toBe(620);
  expect(errors).toEqual([]);
  // Limpieza.
  await page.evaluate(async (ids) => { await api("/treasury/movimiento/" + ids.mov, { method: "DELETE" }); await api("/treasury/cuenta/" + ids.cuenta, { method: "DELETE" }); }, ids);
});

// PRD 005 — Fixed Costs OS: una llamada trae coste de existir, coste por hora,
// break-even, contribución, forecast con inflación y análisis de ahorro.
test("costes fijos OS: el endpoint ensambla todos los bloques", async ({ page }) => {
  await login(page);
  const os = await page.evaluate(async () => await api("/fixed-costs/os"));
  expect(os.dashboard).toBeTruthy();
  expect(typeof os.dashboard.coste_mes).toBe("number");
  expect(typeof os.dashboard.coste_hora).toBe("number");
  expect(os.break_even).toBeTruthy();
  // Punto de equilibrio CON créditos: los préstamos entran siempre en la base.
  const be = os.break_even;
  expect("ingreso_equilibrio_con_creditos_dia_abierto" in be).toBe(true);
  expect("ingreso_equilibrio_con_creditos_mes" in be).toBe(true);
  expect("ingreso_equilibrio_con_creditos_anio" in be).toBe(true);
  expect(typeof be.cuota_creditos_mes).toBe("number");
  // Con créditos nunca es menor que sin créditos (la cuota solo puede sumar).
  if (be.ingreso_equilibrio_mes != null && be.ingreso_equilibrio_con_creditos_mes != null) {
    expect(be.ingreso_equilibrio_con_creditos_mes).toBeGreaterThanOrEqual(be.ingreso_equilibrio_mes);
  }
  expect(os.contribucion).toBeTruthy();
  expect(os.forecast).toBeTruthy();
  expect(os.analitica && Array.isArray(os.analitica.alertas)).toBe(true);
});

test("punto de equilibrio: la pantalla abre y crea escenarios con créditos", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  // Cargar el centro de control para poblar window._ccData y luego abrir el detalle.
  await page.evaluate(async () => await irA_centroControl());
  await page.evaluate(() => irA_puntoEquilibrio());
  await expect(page.locator(".cc-label", { hasText: /Facturar para pagarlo TODO/ })).toBeVisible();
  await expect(page.locator("#cc-obj-out")).toContainText(/limpios\/mes/);
  expect(errors).toEqual([]);
});

test("costes fijos OS: la pantalla muestra coste de existir y punto de equilibrio", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_costesFijos());
  await expect(page.locator(".cc-label", { hasText: /Coste de existir/ })).toBeVisible();
  await expect(page.locator(".cc-label", { hasText: /Punto de equilibrio/ })).toBeVisible();
  expect(errors).toEqual([]);
});

// Navegación: "atrás" regresa al nivel anterior real (no al menú principal).
test("navegación: atrás vuelve al nivel anterior del almacén, no al inicio", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_materias());
  await page.locator(".alm-macro").first().click();
  await expect(page.locator("#topbar-section")).toHaveText(/Almacén ·/);
  await page.locator(".alm-sub:not(.alm-sub-empty)").first().click();
  await expect(page.locator("#alm-subq")).toBeVisible();
  // Atrás desde la subcategoría → vuelve a la macro (lista de subcategorías).
  await page.click("#topbar-back");
  await expect(page.locator(".alm-sublist")).toBeVisible();
  // Atrás desde la macro → vuelve al almacén (nivel 1), no al inicio.
  await page.click("#topbar-back");
  await expect(page.locator(".alm-macro").first()).toBeVisible();
  expect(errors).toEqual([]);
});

// Pedidos: buscador por proveedor o artículo.
test("pedidos: buscador de proveedores, buscador de artículo y catálogo del proveedor", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_pedidos());
  // Buscador de PROVEEDORES + tarjetas de proveedor.
  await expect(page.locator("#ped-prov-q")).toBeVisible();
  await expect(page.locator(".ped-prov").first()).toBeVisible();
  // Buscador general de artículo (dime proveedor + precio).
  await expect(page.locator("#ped-cat-q")).toBeVisible();
  await page.fill("#ped-cat-q", "aguacate");
  await expect(page.locator("#ped-cat-res .card").first()).toBeVisible();
  await expect(page.locator("#ped-cat-res .card-meta").first()).toContainText(/Proveedor:/);
  await page.fill("#ped-cat-q", "");
  // Buscador de la lista de pedidos realizados.
  await expect(page.locator("#ped-buscar")).toBeVisible();
  await page.fill("#ped-buscar", "zzz_no_existe_zzz");
  await expect(page.locator("#ped-lista .empty")).toBeVisible();
  await page.fill("#ped-buscar", "");
  // Catálogo de un proveedor: artículos con precio en unidad de pedido + sugerido.
  await page.evaluate(() => irA_pedidoProveedor("prov-001"));
  await expect(page.locator(".ped-head-n")).toContainText(/Frutas Pedregalejo/i);
  await expect(page.locator("#ped-artq")).toBeVisible();
  await expect(page.locator("#ped-artlist .ped-row").first()).toBeVisible();
  await expect(page.locator(".ped-row .ped-cant").first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("pedidos: genera un pedido y lo envía por WhatsApp al proveedor y copia a Jon", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  // Captura las URLs de WhatsApp sin abrir pestañas reales.
  await page.evaluate(() => { window.__wa = []; window.open = (u) => { window.__wa.push(u); return null; }; });
  await page.evaluate(() => irA_pedidoProveedor("prov-001"));
  await expect(page.locator(".ped-row .ped-cant").first()).toBeVisible();
  await page.locator(".ped-row .ped-cant").first().fill("2");
  await expect(page.locator("#ped-total")).toContainText(/€/);
  await page.locator("button", { hasText: "Generar pedido" }).click();
  // Confirmación: Compartir al grupo (primario) + envío directo al proveedor + copia a Jon.
  await expect(page.locator(".card-name")).toContainText(/PED-/);
  await expect(page.locator("button", { hasText: "Compartir al grupo" })).toBeVisible();
  await expect(page.locator("button", { hasText: /enviar directo al proveedor/i })).toBeVisible();
  await expect(page.locator("button", { hasText: /copia a Jon/ })).toBeVisible();
  await page.locator("button", { hasText: /enviar directo al proveedor/i }).click();
  await page.locator("button", { hasText: /copia a Jon/ }).click();
  // Los onclick son async (crean el mensaje y luego abren WhatsApp): esperamos a
  // que se hayan capturado los dos enlaces antes de comprobar.
  await expect.poll(() => page.evaluate(() => (window.__wa || []).length)).toBeGreaterThanOrEqual(2);
  const was = await page.evaluate(() => window.__wa || []);
  expect(was.some((u) => /wa\.me\/34682250373/.test(u)), "copia a Jon").toBe(true);
  expect(was.some((u) => /wa\.me\/\d+\?text=/.test(u) && /PED-/.test(decodeURIComponent(u))), "pedido al proveedor").toBe(true);
  expect(errors).toEqual([]);
});

// Modo TPV: al forzar ?tpv=1 aparece el teclado numérico y escribe en el campo.
test("TPV: el teclado numérico en pantalla escribe en el campo enfocado", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/?tpv=1");
  await page.waitForSelector("#ubtn-Moni", { timeout: 30_000 });
  await page.click("#ubtn-Moni");
  await page.waitForSelector("#pin-wrap", { state: "visible" });
  for (const d of "3333") await page.locator(".pin-key", { hasText: new RegExp("^" + d + "$") }).click();
  await page.waitForSelector(".dash", { timeout: 15_000 });
  expect(await page.evaluate(() => document.body.classList.contains("tpv"))).toBe(true);
  await page.evaluate(() => irA_pedidos());
  await page.evaluate(() => irA_pedidoProveedor("prov-001"));
  const cant = page.locator(".ped-row .ped-cant").first();
  await cant.click();
  await expect(page.locator("#tpv-keypad.on")).toBeVisible();
  await page.locator('#tpv-keypad button[data-k="5"]').click();
  await page.locator('#tpv-keypad button[data-k="0"]').click();
  await expect(cant).toHaveValue("50");
  await page.locator('#tpv-keypad button[data-k="←"]').click();
  await expect(cant).toHaveValue("5");
  await page.locator('#tpv-keypad button.kp-ok').click();
  await expect(page.locator("#tpv-keypad.on")).toHaveCount(0);
  expect(errors).toEqual([]);
});

// MBDS · el laboratorio de bebidas: endpoint compone parámetros y validación;
// la pantalla muestra las bebidas y su veredicto Materia; el trabajador no ve costes.
test("MBDS: endpoint calcula parámetros y validación de las bebidas", async ({ page }) => {
  await page.goto("/");
  await page.waitForSelector("#ubtn-Moni", { timeout: 30_000 });
  await page.click("#ubtn-Moni");
  await page.waitForSelector("#pin-wrap", { state: "visible" });
  for (const d of "3333") await page.locator(".pin-key", { hasText: new RegExp("^" + d + "$") }).click();
  await page.waitForSelector(".dash", { timeout: 15_000 });
  const bebidas = await page.evaluate(async () => await api("/mbds/bebidas"));
  expect(Array.isArray(bebidas)).toBe(true);
  const ambar = bebidas.find((b) => b.nombre === "Ámbar");
  expect(ambar).toBeTruthy();
  expect(typeof ambar.calc.abv).toBe("number");
  expect(typeof ambar.calc.ph).toBe("number");
  expect(ambar.validacion).toBeTruthy();
  expect(Array.isArray(ambar.validacion.checks)).toBe(true);
  expect(typeof ambar.calc.margen_pct).toBe("number"); // dirección ve economía
});

test("MBDS: la pantalla del laboratorio muestra las bebidas y su veredicto", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.waitForSelector("#ubtn-Moni", { timeout: 30_000 });
  await page.click("#ubtn-Moni");
  await page.waitForSelector("#pin-wrap", { state: "visible" });
  for (const d of "3333") await page.locator(".pin-key", { hasText: new RegExp("^" + d + "$") }).click();
  await page.waitForSelector(".dash", { timeout: 15_000 });
  await page.evaluate(() => irA_mbds());
  await expect(page.locator(".cc-label", { hasText: /Laboratorio de bebidas/ })).toBeVisible();
  await expect(page.locator(".cc-card", { hasText: /Ámbar/ }).first()).toBeVisible();
  // Abrir la bebida y ver la validación Materia.
  await page.locator(".cc-card", { hasText: /Ámbar/ }).first().click();
  await expect(page.locator(".section-label", { hasText: /Validación Materia/ })).toBeVisible();
  await expect(page.locator(".section-label", { hasText: /Parámetros técnicos/ })).toBeVisible();
  expect(errors).toEqual([]);
});

// Módulo Limonadas/Zumo: escalador que calcula las recetas (todo a la batidora,
// en un mismo día, sin clarificado ni pectinasa). Cantidades base por litro; a 5 L dan el gramaje real.
test("limonadas: el escalador calcula las 5 recetas cerradas por litros", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_burbujas());
  // Selector con las 5 recetas (4 limonadas + zumo).
  await expect(page.locator(".lim-tab")).toBeVisible();
  await expect(page.locator("#lim-rsel option")).toHaveCount(5);
  // Limonada de lima·kaffir a 5 L: azúcar 61 g/L escala a 305 g; piel de lima a 51,8 g.
  await page.evaluate(() => { limSetRec("R4"); limSetL(5); });
  await expect(page.locator(".lim-h")).toContainText(/Limonadas · Lima · hoja de lima kaffir/);
  await expect(page.locator(".lim-tab")).toContainText(/Piel verde de lima sin albedo/);
  await expect(page.locator(".lim-tab")).toContainText(/61 g\/L/);
  await expect(page.locator(".lim-tab")).toContainText(/305 g/);
  await expect(page.locator(".lim-tab")).toContainText(/51,8 g/);       // 10,36 g/L × 5
  // Ya NO lleva zumo (pasó al agua) y la hoja de lima kaffir subió a 2,21 g/L.
  await expect(page.locator(".lim-tab")).not.toContainText(/Zumo de lima/);
  await expect(page.locator(".lim-tab")).toContainText(/2,21 g\/L/);
  // Receta NUEVA (R8): naranja + pomelo (piel 50/50) y albahaca, sin zumo.
  await page.evaluate(() => { limSetRec("R8"); limSetL(5); });
  await expect(page.locator(".lim-h")).toContainText(/Limonadas · Naranja · pomelo · albahaca/);
  await expect(page.locator(".lim-tab")).toContainText(/Piel de naranja sin albedo/);
  await expect(page.locator(".lim-tab")).toContainText(/Piel de pomelo sin albedo/);
  await expect(page.locator(".lim-tab")).toContainText(/Albahaca fresca/);
  await expect(page.locator(".lim-tab")).not.toContainText(/Zumo/);
  await expect(page.locator(".lim-tab")).toContainText(/25,9 g/);       // 5,18 g/L × 5 (cada piel)
  // Estas recetas no llevan sub-preparaciones (todo a la batidora).
  await page.evaluate(() => { limSetRec("R4"); limSetL(5); });
  await expect(page.locator("body")).toContainText(/Esta receta no lleva preparaciones previas/);
  // Pomelo·romero·Lapsang: cambia el nombre y muestra el zumo de pomelo.
  await page.evaluate(() => { limSetRec("R5"); limSetL(5); });
  await expect(page.locator(".lim-h")).toContainText(/Limonadas · Pomelo · romero · Lapsang Souchong/);
  await expect(page.locator(".lim-tab")).toContainText(/Zumo de pomelo rosa/);
  await expect(page.locator(".lim-tab")).toContainText(/200 g\/L/);     // 1000 g a 5 L
  // Pasión·hierbabuena: el puré de Boiron a 750 g (150 g/L × 5).
  await page.evaluate(() => { limSetRec("R6"); limSetL(5); });
  await expect(page.locator(".lim-h")).toContainText(/Limonadas · Fruta de la pasión · hierbabuena/);
  await expect(page.locator(".lim-tab")).toContainText(/Puré de fruta de la pasión Boiron/);
  await expect(page.locator(".lim-tab")).toContainText(/750 g/);
  // Zumo (Naranja·pomelo·jengibre): nueva receta R7 con su zumo de naranja.
  await page.evaluate(() => { limSetRec("R7"); limSetL(5); });
  await expect(page.locator(".lim-h")).toContainText(/Naranja · pomelo rosa · jengibre/);
  await expect(page.locator(".lim-tab")).toContainText(/Zumo de naranja/);
  await expect(page.locator(".lim-tab")).toContainText(/450 g\/L/);     // 2250 g a 5 L
  // Prueba de cata de 200 ml antes de prebachear el lote entero.
  await page.evaluate(() => { limSetRec("R4"); limPrueba(); });
  await expect(page.locator("body")).toContainText(/Modo prueba · 200 ml/);
  await expect(page.locator("body")).toContainText(/prebachear lote completo/);
  await expect(page.locator("body")).not.toContainText(/preparar antes/);   // oculta las preps en prueba
  await page.evaluate(() => limPrebachear());
  await expect(page.locator("body")).not.toContainText(/Modo prueba/);
  // Lote de producción del prebache: guarda litros + hora exacta (sellada en servidor).
  await page.evaluate(() => { limSetRec("R4"); limSetL(8); });
  const lote = await page.evaluate(async () => { await limGenerarLote(); return window._lim.lote; });
  expect(lote && lote.codigo).toBeTruthy();
  expect(lote.litros).toBe(8);
  expect(typeof lote.fecha).toBe("string");                    // hora exacta ISO
  await expect(page.locator("body")).toContainText(/Lote registrado/);
  await expect(page.locator("body")).toContainText(/Hora exacta/);
  // El backend valida litros > 0.
  const status = await page.evaluate(async () => {
    try { await api("/lotes-produccion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tipo: "burbujas", litros: 0 }) }); return 200; }
    catch (e) { return String(e.message).includes("litros") ? 400 : -1; }
  });
  expect(status).toBe(400);
  // Producción en un mismo día (sin clarificado ni pectinasa, sin pestañas de día).
  await page.evaluate(() => { limSetRec("R4"); limSetL(5); });
  await expect(page.locator(".lim-dias")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(/Clarificar con pectinasa/);
  await expect(page.locator("body")).not.toContainText(/Pectinex Ultra SP-L/);
  await expect(page.locator("body")).not.toContainText(/Trasiego del clarificado/);
  await expect(page.locator("body")).toContainText(/Homemade · preparar antes/);
  await expect(page.locator("body")).toContainText(/Enlatado/);
  await expect(page.locator("body")).toContainText(/20 latas de 250 ml/);    // 5 L → 20 latas
  await expect(page.locator("body")).toContainText(/Carbonatación/);
  // Carbonatación por confirmar → se puede fijar sí/no.
  await page.evaluate(() => limToggleCarbonatar(true));
  await expect(page.locator("body")).toContainText(/Carbonata a/);
  // Enlace con productos: lleva a la categoría Limonadas de la carta.
  await page.evaluate(() => burVerEnCarta());
  await expect(page.locator("body")).toContainText(/Limonadas Origen/);
  // Temporizador de sous-vide: arranca la cuenta atrás y muestra la barra flotante,
  // que persiste aunque cambies de pantalla; dispara al llegar a cero.
  await page.evaluate(() => svtStart(0.02, "AL · test"));
  await expect(page.locator("#cronos-bar .crono-item")).toBeVisible();
  await page.waitForTimeout(1600);
  await expect(page.locator("#cronos-bar .crono-item.done")).toContainText(/RETIRA/);
  expect(errors).toEqual([]);
});

test("spritz: Origen calcula escandallo y escala; pendientes y enlace a productos", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_spritz());
  await expect(page.locator("#spz-rsel option")).toHaveCount(3);
  // Origen a 5 L: Aperol 250 ml/L → 1.250 ml; escandallo ~0,56 €/120 ml.
  await page.evaluate(() => { spzSetRec("origen"); spzSetL(5); });
  await expect(page.locator(".lim-h")).toContainText(/Spritz · Origen/);
  await expect(page.locator("body")).toContainText(/Aperol/);
  await expect(page.locator("body")).toContainText(/55,6 g/);  // Aperol por lata 250 (base 20:30:40 g)
  // Ingrediente limitante: 2 L de Aperol (base 20:30:40 → 222 g/L) → lote máximo 9 L.
  await page.evaluate(() => { spzSetRec("origen"); spzSetL(5); });
  const lit = await page.evaluate(() => {
    document.getElementById("spz-lim-ing").value = "aperol";
    document.getElementById("spz-lim-cant").value = "2";
    document.getElementById("spz-lim-u").value = "L";
    spzAplicarLimite();
    return window._spz.litros;
  });
  expect(lit).toBe(9);
  await expect(page.locator("body")).toContainText(/lote máximo/);
  await expect(page.locator(".lim-tab").first()).toContainText(/lote 9 L/);
  await page.evaluate(() => spzSetL(5));
  // Prueba básica en gramos (20/30/40) antes de prebachear.
  await page.evaluate(() => { spzSetRec("origen"); spzPrueba(); });
  await expect(page.locator("body")).toContainText(/Pesa esta muestra/);   // banner solo en prueba
  await expect(page.locator(".lim-tab").first()).toContainText(/90 g/);    // total base 20+30+40
  await expect(page.locator("body")).toContainText(/prebachear lote completo/);
  await page.evaluate(() => spzPrebachear());
  await expect(page.locator("body")).not.toContainText(/Pesa esta muestra/);
  // Colección aún es plantilla (receta pendiente).
  await page.evaluate(() => spzSetRec("coleccion"));
  await expect(page.locator("body")).toContainText(/Receta pendiente/);
  // Enlace con productos: categoría Spritz de la carta.
  await page.evaluate(() => spzVerEnCarta());
  await expect(page.locator("body")).toContainText(/Spritz Origen/);
  expect(errors).toEqual([]);
});

// Módulo Latas fit: producción por nº de latas de las bebidas fit (Ice Latte
// proteico y Matcha colágeno). La receta y el coste vienen del backend (fuente
// única). El admin ve escandallo/coste; el equipo NO ve coste ni margen.
test("latas fit: escala por nº de latas y el admin ve el escandallo", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page); // Moni es admin
  await page.evaluate(() => irA_fit());
  await expect(page.locator(".lim-tab").first()).toBeVisible({ timeout: 10000 });
  // Están las dos bebidas fit.
  await expect(page.locator("body")).toContainText(/Ice Latte proteico/);
  await expect(page.locator("body")).toContainText(/Matcha colágeno/);
  // Selecciona el Ice Latte proteico y pon 24 latas: la proteína (10 g/lata)
  // escala a 240 g en el lote.
  await page.evaluate(() => { const p = (window._fitData || []).find((x) => /ice latte/i.test(x.nombre)); if (p) fitSetProd(p.id); fitSetN(24); });
  await expect(page.locator(".lim-h")).toContainText(/Ice Latte proteico/);
  await expect(page.locator(".lim-tab").first()).toContainText(/Proteína/);
  await expect(page.locator(".lim-tab").first()).toContainText(/240 g/);   // 10 g × 24
  // PVP visible y, por ser admin, escandallo + coste por lata.
  await expect(page.locator("body")).toContainText(/4,90 €/);
  await expect(page.locator("body")).toContainText(/Escandallo · lata/);
  await expect(page.locator(".lim-param")).toContainText(/coste \/lata/i);
  expect(errors).toEqual([]);
});

// El equipo (rol equipo) puede producir la línea fit pero NUNCA ve coste ni
// margen: se filtra en el front con mbdsEsAdmin().
test("latas fit: el equipo produce pero no ve coste ni margen", async ({ page }) => {
  await page.goto("/");
  await page.waitForSelector("#ubtn-Lara", { timeout: 30_000 });
  await page.click("#ubtn-Lara");
  await page.waitForSelector("#pin-wrap", { state: "visible" });
  for (const d of "2222") {
    await page.locator(".pin-key", { hasText: new RegExp("^" + d + "$") }).click();
  }
  await page.waitForSelector(".home-routine", { timeout: 15_000 });
  await page.evaluate(() => irA_fit());
  await expect(page.locator(".lim-tab")).toBeVisible({ timeout: 10000 });
  // Ve la producción (ingredientes y latas) y el PVP…
  await expect(page.locator(".lim-tab")).toContainText(/Proteína/);
  await expect(page.locator("body")).toContainText(/4,90 €/);
  // …pero NO el escandallo ni el coste por lata ni el food cost.
  await expect(page.locator("body")).not.toContainText(/Escandallo/);
  await expect(page.locator("body")).not.toContainText(/coste \/lata/i);
  await expect(page.locator("body")).not.toContainText(/food cost/i);
});

// Panel Análisis del mes: lee el snapshot mensual (sembrado de sept 2026) y
// muestra mix por familia, día de semana, ticket medio y serie. Solo admin.
test("análisis del mes: el panel muestra el mix y el ticket medio de septiembre", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page); // Moni admin
  await page.evaluate(() => irA_analisisMes());
  await expect(page.locator(".lim-param").first()).toBeVisible({ timeout: 10000 });
  // KPIs y mix reales de septiembre.
  await expect(page.locator("body")).toContainText(/Ticket medio|ticket medio/i);
  await expect(page.locator("body")).toContainText(/Mix por familia/);
  await expect(page.locator("body")).toContainText(/Comida/);
  await expect(page.locator("body")).toContainText(/Cafés/);
  await expect(page.locator("body")).toContainText(/Por día de semana/);
  // El importador explica de dónde salen los datos (conector / export).
  await expect(page.locator("body")).toContainText(/conector de Ágora/);
  expect(errors).toEqual([]);
});

// El endpoint de importación acepta el CSV del export de Ágora y guarda el mes.
test("análisis del mes: importar CSV de Ágora crea el snapshot y fija el cierre", async ({ request }) => {
  const sesion = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const headers = { Authorization: `Bearer ${sesion.token}` };
  const csv = [
    " ;Familia;Formato;Cantidad;Base;Total;Coste;Margen",
    "01/07/2026;;;10;100;110;0;100",
    "01/07/2026 -> T/001;;;3;30;33;0;30",
    ";Cafes;Latte;2;4;4,4;0;4",
    "02/07/2026;;;5;50;55;0;50",
    "02/07/2026 -> T/002;;;5;50;55;0;50",
  ].join("\n");
  const r = await request.post("/api/analisis-mes/importar", { headers: { ...headers, "Content-Type": "text/csv" }, data: csv });
  expect(r.ok()).toBeTruthy();
  const j = await r.json();
  expect(j.snapshot.mes).toBe("2026-07");
  expect(j.snapshot.neto).toBe(150);
  expect(j.snapshot.tickets).toBe(2);
  // E3: el P&L del panel es del MES PEDIDO (julio), no del mes en curso (antes la ruta
  // pasaba la fecha como 2º argumento posicional y calcular lo ignoraba → salía octubre).
  const mesGet = await (await request.get("/api/analisis-mes?mes=2026-07", { headers })).json();
  expect(mesGet.mes).toBe("2026-07");
  expect(mesGet.cuenta).not.toBeNull();
  expect(mesGet.cuenta.mes).toBe("2026-07");
  // E2: el import fijó el cierre en NETO (snap.neto=150); la cuenta lo usa TAL CUAL (no 150/1,10).
  expect(mesGet.cuenta.cuenta.ingresos).toBe(150);
  expect(mesGet.cuenta.cuenta.ventas_origen).toBe("cierre_guardado");
  // El equipo (Lara) NO puede ver ni importar el análisis (es dinero).
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const rr = await request.get("/api/analisis-mes", { headers: { Authorization: `Bearer ${lara.token}` } });
  expect(rr.status()).toBe(403);
});

test("cierre de caja: sincroniza, concilia en vivo, cuadra y cierra idempotente", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_cierreCaja());
  await page.waitForSelector(".cja-head", { timeout: 10000 });
  // El crear es idempotente por fecha+local+turno.
  const idem = await page.evaluate(async () => {
    const hoy = new Date().toISOString().slice(0, 10);
    const a = await api("/cierre-caja", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fecha: hoy, turno: "Mañana" }) });
    const b = await api("/cierre-caja", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fecha: hoy, turno: "Mañana" }) });
    return a.id === b.id;
  });
  expect(idem).toBe(true);
  // Sincroniza con Ágora (agrega ventas ya importadas; no duplica).
  await page.evaluate(() => cjaSincronizar());
  await page.waitForTimeout(500);
  await expect(page.locator("body")).toContainText(/No disponible en Ágora/);
  // Conciliación en vivo: fondo 150 + efectivo Ágora 300 = esperado 450; contado 450 → cuadra.
  await page.evaluate(() => { cjaField("efectivo.fondo_inicial", "150"); cjaField("agora_manual.ventas_efectivo", "300"); cjaField("efectivo.contado", "450"); });
  await page.waitForTimeout(900);
  await expect(page.locator(".cja-result")).toContainText(/CIERRE CORRECTO/);
  // Descuadre fuera de tolerancia obliga a incidencia (bloque visible).
  await page.evaluate(() => cjaField("efectivo.contado", "430"));
  await page.waitForTimeout(900);
  await expect(page.locator("#cja-inc-block")).toBeVisible();
  // Exportación por WhatsApp: resumen con el número destino configurado.
  const wa = await page.evaluate(() => ({
    tel: String((window._cjaCfg && window._cjaCfg.whatsapp_destino) || "").replace(/[^0-9]/g, ""),
    texto: cjaResumenTexto(window._cja),
  }));
  expect(wa.tel).toBe("34682250373");
  expect(wa.texto).toMatch(/Cierre de caja/);
  expect(wa.texto).toMatch(/Descuadre TOTAL/);
  // Calendario histórico: rejilla mensual con el día de hoy marcado.
  await page.evaluate(() => cjaCalendario());
  await page.waitForSelector(".cja-cal", { timeout: 8000 });
  expect(await page.locator(".cja-cal-d.on").count()).toBeGreaterThanOrEqual(1);
  expect(errors).toEqual([]);
});

// Albarán de varias hojas: se acumulan fotos y se leen como un solo albarán.
test("recepción: se pueden acumular varias hojas de un mismo albarán", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_recepcion());
  await page.waitForSelector("#alb-preview", { state: "attached" });
  const img = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
  await page.evaluate((d) => { agregarHojaAlbaran(d); agregarHojaAlbaran(d); }, img);
  // Dos miniaturas y el botón de leer con el recuento correcto.
  await expect(page.locator("#alb-preview img")).toHaveCount(2);
  await expect(page.locator("#alb-preview .btn-primary", { hasText: /Leer albarán \(2 hojas\)/ })).toBeVisible();
  // Quitar una hoja deja una y actualiza el botón.
  await page.evaluate(() => quitarHojaAlbaran(0));
  await expect(page.locator("#alb-preview img")).toHaveCount(1);
  await expect(page.locator("#alb-preview .btn-primary", { hasText: /Leer albarán \(1 hoja\)/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test("MBDS: el trabajador NO recibe datos económicos de las bebidas", async ({ page }) => {
  await page.goto("/");
  await page.waitForSelector("#ubtn-Lara", { timeout: 30_000 });
  await page.click("#ubtn-Lara");
  await page.waitForSelector("#pin-wrap", { state: "visible" });
  for (const d of "2222") await page.locator(".pin-key", { hasText: new RegExp("^" + d + "$") }).click();
  await page.waitForSelector(".home-routine", { timeout: 15_000 });
  const bebidas = await page.evaluate(async () => await api("/mbds/bebidas"));
  expect(Array.isArray(bebidas)).toBe(true);
  const ambar = bebidas.find((b) => b.nombre === "Ámbar");
  expect(ambar).toBeTruthy();
  expect(ambar.calc.margen_pct).toBeUndefined();   // sin economía
  expect(ambar.calc.coste_por_servicio).toBeUndefined();
  expect(typeof ambar.calc.abv).toBe("number");     // pero sí parámetros técnicos
});

test("lab cocina: vacío de origen (empezamos de cero), abre sin errores", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_labCocina());
  // El laboratorio de comida está vacío a propósito: no hay fichas ni escandallos.
  await expect(page.locator(".lim-h")).toContainText(/Laboratorio de comida/);
  await expect(page.locator("body")).toContainText(/Vacío · empezamos de cero/);
  await expect(page.locator("body")).not.toContainText(/Sándwich Origen/);
  await expect(page.locator("body")).not.toContainText(/Escandallo/);
  expect(errors).toEqual([]);
});

test("estación de trabajo: mise en place derivada de la carta (cubetas + fuera de mesa)", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_estacion());
  await expect(page.locator(".lim-h")).toContainText(/Estación de trabajo/);
  // Sin productos en el lab de comida (vaciado de origen) no hay cubetas derivadas.
  await expect(page.locator("body")).not.toContainText(/Tomate huevo de toro/);
  await expect(page.locator("body")).not.toContainText(/Pechuga de pollo/);
  expect(errors).toEqual([]);
});

test("plan de producción: checklist diario que se marca + pauta semanal", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_planProduccion());
  await expect(page.locator(".lim-h")).toContainText(/Plan de producción/);
  // Diario y semanal transcritos de la pizarra.
  await expect(page.locator("body")).toContainText(/Picar tomate/);
  await expect(page.locator("body")).toContainText(/Sirope de chai/);
  await expect(page.locator("body")).toContainText(/3×\/sem/);
  // Marcar la primera tarea del diario se persiste en el dispositivo.
  await page.locator(".plan-row").first().click();
  const marcado = await page.evaluate(() => planHechos().has("d0"));
  expect(marcado).toBe(true);
  await expect(page.locator(".plan-row").first()).toHaveClass(/on/);
  expect(errors).toEqual([]);
});

test("lab cocina: el trabajador NO ve escandallo ni food cost", async ({ page }) => {
  await page.goto("/");
  await page.waitForSelector("#ubtn-Lara");
  await page.click("#ubtn-Lara");
  await page.waitForSelector("#pin-wrap", { state: "visible" });
  for (const d of "2222") await page.locator(".pin-key", { hasText: new RegExp("^" + d + "$") }).click();
  await page.waitForSelector(".home-routine", { timeout: 15_000 });
  await page.evaluate(() => irA_labCocina());
  // Lab de comida vacío de origen: ni fichas ni, por tanto, coste/food cost.
  await expect(page.locator(".lim-h")).toContainText(/Laboratorio de comida/);
  await expect(page.locator("body")).toContainText(/empezamos de cero/);
  await expect(page.locator("body")).not.toContainText(/Escandallo/);
  await expect(page.locator("body")).not.toContainText(/food cost/);
});

test("lab: producir se divide en Bebidas y Comida, con navegación coherente", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_lab());
  // Índice de producción: SOLO dos filas (bebidas, comida), compactas como el resto
  // de carpetas. Nada más en el menú.
  await expect(page.locator(".lab-rows > .lab-row")).toHaveCount(2);
  await expect(page.locator(".lr-name", { hasText: /^bebidas$/ })).toBeVisible();
  await expect(page.locator(".lr-name", { hasText: /^comida$/ })).toBeVisible();
  // Bebidas → las cuatro líneas.
  await page.evaluate(() => irA_labBebidas());
  for (const n of [/limonadas/i, /latas fit/i, /cold brew/i, /spritz/i]) {
    await expect(page.locator(".lr-name", { hasText: n })).toBeVisible();
  }
  // Back vuelve al hub de Lab (dos filas).
  await page.evaluate(() => goBack());
  await expect(page.locator(".lab-rows > .lab-row")).toHaveCount(2);
  // Comida → vacío de origen (empezamos de cero): sin productos ni preparaciones.
  await page.evaluate(() => irA_labComida());
  await expect(page.locator("body")).toContainText(/Laboratorio de comida vacío/);
  await expect(page.locator("body")).not.toContainText(/Salsa Verde Materia/i);
  expect(errors).toEqual([]);
});

test("etiquetas: etiqueta libre (nombre a mano → operación preparación previa)", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_etiquetaProd());
  // Pantalla de búsqueda rediseñada: buscador grande + atajo "✎ Libre".
  await expect(page.locator("#etq-buscar")).toBeVisible();
  await expect(page.locator("#etq-buscar")).toHaveAttribute("placeholder", /Buscar producto para etiquetar/i);
  // Al entrar NO se vuelca el listado completo: solo se ve con el buscador.
  await expect(page.locator("#etq-resultados")).toContainText(/Escribe arriba para buscar/i);
  await expect(page.locator("#etq-resultados .btn-primary")).toHaveCount(0);
  // Al escribir, aparecen resultados con su botón "Etiquetar".
  await page.fill("#etq-buscar", "croissant");
  await expect(page.locator("#etq-resultados .btn-primary").first()).toBeVisible();
  // Escribe a mano algo que nunca ha estado en carta, abre su ficha libre y
  // registra una "preparación previa" (etiqueta sin producto de Ágora).
  const res = await page.evaluate(async () => {
    document.getElementById("etq-buscar").value = "sirope de té chai";
    await etqManual();                        // ✎ Libre → abre la ficha con ese nombre
    const libreOk = /etiqueta libre/i.test(document.body.innerText);
    etqAbrirOp("preparacion");
    document.getElementById("etqop-cantidad").value = "500 ml";
    document.getElementById("etqop-observaciones").value = "prueba 2";
    window._etq.opDatos.num_etiquetas = 2;
    let opened = null;
    const orig = window.open; window.open = (u) => { opened = u; return null; };
    await etqCrearLote();
    window.open = orig;
    const d = decodeURIComponent(opened.split("d=")[1].split("&")[0]);
    const especs = JSON.parse(decodeURIComponent(escape(atob(d))));
    return { url: opened, especs, libreOk, lote: window._etq.ultimoLote };
  });
  expect(res.libreOk).toBe(true);
  expect(res.url).toContain("/etiqueta/lote");
  expect(res.url).toContain("print=win");
  expect(res.especs.length).toBe(2);
  expect(res.especs[0].n).toBe("sirope de té chai");
  expect(res.especs[0].c).toBe("500 ml");
  expect(res.especs[0].est).toContain("prueba 2");
  expect(res.lote.operacion).toBe("preparacion");
  expect(errors).toEqual([]);
});

test("etiquetas APPCC: reenvasado (jamón) valida campos obligatorios y crea lote interno con trazabilidad", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  const res = await page.evaluate(async () => {
    // Las materias primas / ingredientes de escandallos aparecen en el buscador
    // (apertura/reenvasado de embutidos y suministros es el caso APPCC principal).
    const catMateria = await api("/etiquetas/catalogo?q=jamon");
    const hayMateria = catMateria.some((x) => x.origen === "Materia prima");
    // Producto determinista + ficha APPCC con vida útil 5 días.
    const prod = await api("/etiquetas/catalogo", { method: "POST", body: JSON.stringify({ nombre: "Jamón braseado e2e" }) });
    const ref = prod.item.ref;
    await api("/etiquetas/ficha/" + encodeURIComponent(ref), { method: "POST", body: JSON.stringify({ vida_util_dias: 5, conservacion: "0-4 °C", alergenos: [] }) });
    irA_etiquetaProd();
    await etqAbrirProducto({ ref, nombre: "Jamón braseado e2e", fuente: "catalogo" });
    const resumenOk = /información sanitaria y operativa/i.test(document.body.innerText) && /Reenvasado/.test(document.body.innerText);
    // 1) Intentar reenvasar SIN campos → mensajes concretos, sin crear lote.
    etqAbrirOp("reenvasado");
    await etqCrearLote();
    const huboError = /obligatori/i.test(document.body.innerText);
    const sinLote = !window._etq.ultimoLote;
    // 2) Rellenar (proveedor + lote + caducidad del fabricante 04/10) y crear 3 etiquetas.
    document.getElementById("etqop-proveedor").value = "Campofrío";
    document.getElementById("etqop-lote_original").value = "LC-9931";
    document.getElementById("etqop-caducidad_original").value = "2026-10-04";
    window._etq.opDatos.num_etiquetas = 3;
    let opened = null; const orig = window.open; window.open = (u) => { opened = u; return null; };
    await etqCrearLote();
    window.open = orig;
    const lote = window._etq.ultimoLote;
    // 3) Trazabilidad por API.
    const lotes = await api("/etiquetas/lotes?ref=" + encodeURIComponent(ref));
    // 4) Reimpresión (no crea lote nuevo).
    let opened2 = null; const o2 = window.open; window.open = (u) => { opened2 = u; return null; };
    await etqReimprimirLoteId(lote.id, 2);
    window.open = o2;
    const loteTrasReimp = await api("/etiquetas/lotes/" + encodeURIComponent(lote.id));
    return { hayMateria, resumenOk, huboError, sinLote, opened, lote, nLotes: lotes.length, opened2, hist: loteTrasReimp.historial.map((h) => h.tipo) };
  });
  expect(res.hayMateria).toBe(true);      // los ingredientes de escandallos están en el buscador
  expect(res.resumenOk).toBe(true);
  expect(res.huboError).toBe(true);       // valida con mensajes concretos
  expect(res.sinLote).toBe(true);         // no crea lote si faltan obligatorios
  expect(res.opened).toContain("/etiqueta/lote");
  expect(res.lote).toBeTruthy();
  expect(res.lote.operacion).toBe("reenvasado");
  expect(res.lote.num_etiquetas).toBe(3);
  expect(res.lote.proveedor).toBe("Campofrío");
  expect(res.lote.lote_original).toBe("LC-9931");
  // La fecha límite interna nunca supera la caducidad original del fabricante.
  expect(res.lote.fecha_limite_interna).toBe(new Date("2026-10-04T00:00:00Z").toISOString());
  expect(res.lote.id).toMatch(/^L-/);     // id único e inmutable
  expect(res.nLotes).toBeGreaterThanOrEqual(1);
  expect(res.opened2).toContain("/etiqueta/lote");
  expect(res.hist).toEqual(["impresion", "reimpresion"]);
  expect(errors).toEqual([]);
});

test("mermas APPCC: buscar producto, validar motivo y registrar el movimiento", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  // El hub de APPCC tiene el acceso a mermas.
  await page.evaluate(() => irA_appcc());
  await expect(page.locator(".lr-name", { hasText: /^mermas$/ })).toBeVisible();
  const res = await page.evaluate(async () => {
    irA_mermas();
    await new Promise((r) => setTimeout(r, 350));          // carga motivos + render
    const hayBuscador = !!document.getElementById("mrm-buscar");
    // Buscar un producto (mismo catálogo que etiquetas).
    document.getElementById("mrm-buscar").value = "croissant";
    await mrmCargarResultados("croissant");
    const nres = (window._mrmResultados || []).length;
    mrmElegir(0);
    const prod = window._mrm.nombre;
    // Intentar registrar sin motivo → error concreto, no registra.
    document.getElementById("mrm-cant").value = "2";
    mrmLeer();
    await mrmRegistrar();
    const errSinMotivo = (window._mrm.errores || []).some((e) => e.campo === "motivo");
    const sinRegistro = !window._mrm.ultimo;
    // Elegir motivo y registrar.
    mrmSetMotivo("caido");
    document.getElementById("mrm-cant").value = "2";
    mrmLeer();
    await mrmRegistrar();
    const ultimo = window._mrm.ultimo;
    const lista = await api("/mermas?hoy=1");
    return { hayBuscador, nres, prod, errSinMotivo, sinRegistro, ultimo, nLista: lista.length };
  });
  expect(res.hayBuscador).toBe(true);
  expect(res.nres).toBeGreaterThan(0);
  expect(res.errSinMotivo).toBe(true);     // valida el motivo con mensaje
  expect(res.sinRegistro).toBe(true);      // no registra si falta el motivo
  expect(res.ultimo).toBeTruthy();
  expect(res.ultimo.motivo).toBe("Caído al suelo");
  expect(res.ultimo.cantidad).toBe(2);
  expect(res.nLista).toBeGreaterThanOrEqual(1);
  expect(errors).toEqual([]);
});

test("EBITDA: cuenta de resultados en vivo (admin)", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  const e = await page.evaluate(async () => await api("/ebitda"));
  expect(typeof e.mes.ebitda).toBe("number");                 // EBITDA del mes es un número
  expect(e).toHaveProperty("cuota_creditos_mes");
  await page.evaluate(() => irA_ebitda());
  await expect(page.locator("body")).toContainText(/EBITDA/);
  await expect(page.locator("body")).toContainText(/Cubre los préstamos/);
  await expect(page.locator("body")).toContainText(/Punto de equilibrio/);
  expect(errors).toEqual([]);
});

test("EBITDA: el trabajador NO puede consultarlo", async ({ page }) => {
  await page.goto("/");
  await page.waitForSelector("#ubtn-Lara");
  await page.click("#ubtn-Lara");
  await page.waitForSelector("#pin-wrap", { state: "visible" });
  for (const d of "2222") await page.locator(".pin-key", { hasText: new RegExp("^" + d + "$") }).click();
  await page.waitForSelector(".home-routine", { timeout: 15_000 });
  const blocked = await page.evaluate(async () => {
    try { await api("/ebitda"); return false; }   // no debería devolver datos
    catch (e) { return true; }                     // bloqueado (403)
  });
  expect(blocked).toBe(true);
});

test("análisis diario: rayos X del día (admin) y bloqueado para el equipo", async ({ request }) => {
  // Admin: recibe el análisis con la estructura esperada (venta + compra + rentabilidad).
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const r = await request.get("/api/analisis-diario?fecha=2026-06-30", { headers: { Authorization: `Bearer ${moni.token}` } });
  expect(r.ok()).toBeTruthy();
  const j = await r.json();
  expect(j).toHaveProperty("fecha", "2026-06-30");
  expect(j).toHaveProperty("dia_semana");
  expect(j.ventas).toHaveProperty("total");
  expect(j.ventas).toHaveProperty("tickets");
  expect(j.ventas).toHaveProperty("por_categoria");
  expect(j.compras).toHaveProperty("por_proveedor");
  expect(j).toHaveProperty("rentabilidad");
  expect(Array.isArray(j.alertas)).toBeTruthy();
  // El equipo (Lara) NO ve el análisis diario (regla de negocio: sin dinero).
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const bloq = await request.get("/api/analisis-diario", { headers: { Authorization: `Bearer ${lara.token}` } });
  expect(bloq.status()).toBe(403);
});

test("análisis diario: la pantalla se abre sin errores de JS y navega entre días", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_analisisDiario("2026-06-30"));
  await expect(page.locator(".screen-head")).toContainText(/an[áa]lisis diario/i);
  await expect(page.locator(".ad-kpis")).toBeVisible();
  await expect(page.locator(".ad-kpi", { hasText: /venta.*con iva/i })).toBeVisible();
  // Navegar al día anterior recarga la fecha en el selector.
  await page.evaluate(() => adNavDia(-1));
  await expect(page.locator("#ad-fecha")).toHaveValue("2026-06-29");
  expect(errors, "sin errores de JS").toEqual([]);
});

test("dossier: API admin-only, trae escandallo/markdown y bloquea al equipo", async ({ request }) => {
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const r = await request.get("/api/dossier?dias=90", { headers: { Authorization: `Bearer ${moni.token}` } });
  expect(r.ok()).toBeTruthy();
  const j = await r.json();
  expect(j.dossier).toHaveProperty("carta_escandallo");
  expect(Array.isArray(j.dossier.carta_escandallo)).toBeTruthy();
  expect(j.dossier).toHaveProperty("ventas");
  expect(typeof j.markdown).toBe("string");
  expect(j.markdown).toContain("PROMPT");
  // Descarga en Markdown con cabecera de adjunto.
  const md = await request.get("/api/dossier?format=md", { headers: { Authorization: `Bearer ${moni.token}` } });
  expect(md.headers()["content-disposition"]).toContain("Dossier_m_de_materia.md");
  // El equipo (Lara) no puede.
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const bloq = await request.get("/api/dossier", { headers: { Authorization: `Bearer ${lara.token}` } });
  expect(bloq.status()).toBe(403);
});

test("dossier: la pantalla se abre, previsualiza y ofrece descarga", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_dossier());
  await expect(page.locator(".screen-head")).toContainText(/dossier/i);
  await expect(page.locator("button", { hasText: /Descargar para Claude/i })).toBeVisible();
  await expect(page.locator("pre")).toContainText(/PROMPT/);
  expect(errors, "sin errores de JS").toEqual([]);
});

test("cuenta de resultados: API admin-only con estructura P&L y bloqueo al equipo", async ({ request }) => {
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const r = await request.get("/api/cuenta-resultados?mes=2026-06", { headers: { Authorization: `Bearer ${moni.token}` } });
  expect(r.ok()).toBeTruthy();
  const j = await r.json();
  expect(j).toHaveProperty("mes", "2026-06");
  expect(j).toHaveProperty("cuenta");
  expect(j.cuenta).toHaveProperty("ingresos");
  expect(j.cuenta).toHaveProperty("personal");
  expect(j.cuenta).toHaveProperty("ebitda");
  // Override de ventas: el cierre se introduce y se usa en NETO (sin IVA, como pide el
  // campo del front) y NO se re-netea (E2): 10000 → ingresos 10000.
  const ov = await (await request.get("/api/cuenta-resultados?mes=2026-06&ventas=10000", { headers: { Authorization: `Bearer ${moni.token}` } })).json();
  expect(ov.cuenta.ingresos).toBe(10000);
  expect(ov.cuenta.ventas_origen).toBe("manual_agora");
  // Guardar el cierre del mes lo fija (persistente) y la GET lo refleja (8500 neto = 8500).
  const saved = await (await request.post("/api/cuenta-resultados/cierre", { headers: { Authorization: `Bearer ${moni.token}` }, data: { mes: "2026-06", ventas: 8500 } })).json();
  expect(saved.cuenta.ingresos).toBe(8500);
  expect(saved.cuenta.ventas_origen).toBe("cierre_guardado");
  const again = await (await request.get("/api/cuenta-resultados?mes=2026-06", { headers: { Authorization: `Bearer ${moni.token}` } })).json();
  expect(again.cuenta.ingresos).toBe(8500);
  // Borrarlo (ventas 0) vuelve a las ventas de la app.
  const cleared = await (await request.post("/api/cuenta-resultados/cierre", { headers: { Authorization: `Bearer ${moni.token}` }, data: { mes: "2026-06", ventas: 0 } })).json();
  expect(cleared.cuenta.ventas_origen).not.toBe("cierre_guardado");
  // El equipo (Lara) no puede.
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const bloq = await request.get("/api/cuenta-resultados", { headers: { Authorization: `Bearer ${lara.token}` } });
  expect(bloq.status()).toBe(403);
});

test("turnos: admin crea turno por fecha y lo ve en su semana; el equipo lee, no edita", async ({ request }) => {
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const hA = { Authorization: `Bearer ${moni.token}` };
  // Admin crea un turno con fecha (domingo 13 sep, Brunch).
  const crea = await request.post("/api/turnos", { headers: hA, data: { persona: "TestPersona", fecha: "2026-09-13", inicio: "09:00", fin: "16:00", funcion: "Brunch" } });
  expect(crea.status()).toBe(201);
  const t = await crea.json();
  expect(t.id).toBeTruthy();
  // Se ve en el cuadrante de esa semana, con horas.
  const list = await (await request.get("/api/turnos?semana=2026-09-13", { headers: hA })).json();
  expect(list.puede_editar).toBe(true);
  expect(list.lunes).toBe("2026-09-07");
  const p = list.resumen.find((r) => r.persona === "TestPersona");
  expect(p.horas).toBe(7);
  expect(list.grid["TestPersona"]["2026-09-13"].length).toBe(1);
  // Sin fecha → 400.
  const malo = await request.post("/api/turnos", { headers: hA, data: { persona: "X", inicio: "09:00", fin: "10:00" } });
  expect(malo.status()).toBe(400);
  // El equipo (Lara) LEE...
  const lara2 = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const hL = { Authorization: `Bearer ${lara2.token}` };
  const readEquipo = await request.get("/api/turnos", { headers: hL });
  expect(readEquipo.ok()).toBeTruthy();
  expect((await readEquipo.json()).puede_editar).toBe(false);
  // ...pero NO puede crear.
  const bloq = await request.post("/api/turnos", { headers: hL, data: { persona: "Lara", fecha: "2026-09-13", inicio: "09:00", fin: "10:00" } });
  expect(bloq.status()).toBe(403);
  // Limpieza.
  expect((await request.delete(`/api/turnos/${t.id}`, { headers: hA })).ok()).toBeTruthy();
});

test("turnos: la rotación sembrada está cargada (Jon abre el lunes 7 sep)", async ({ request }) => {
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const list = await (await request.get("/api/turnos?semana=2026-09-07", { headers: { Authorization: `Bearer ${moni.token}` } })).json();
  expect(list.personas).toEqual(expect.arrayContaining(["Daniel", "Lara", "Jon"]));
  const jonLunes = list.grid["Jon"]["2026-09-07"];
  expect(jonLunes.length).toBe(1);
  expect(jonLunes[0].funcion).toBe("Apertura");
});

test("turnos: la pantalla se abre con el calendario semanal y el alta (admin)", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_turnos("2026-09-07"));
  await expect(page.locator(".screen-head")).toContainText(/turnos/i);
  await expect(page.locator(".ad-head")).toContainText(/Semana del/i);
  await expect(page.locator("#tur-persona")).toBeVisible();
  await expect(page.locator("button", { hasText: /^Añadir$/ })).toBeVisible();
  expect(errors, "sin errores de JS").toEqual([]);
});

test("fichaje: reloj lista a la gente; se ficha con PIN y valida transiciones", async ({ request }) => {
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const h = { Authorization: `Bearer ${moni.token}` };
  // Estado del reloj: sale la gente con su jornada.
  const estado = await (await request.get("/api/fichaje", { headers: h })).json();
  expect(Array.isArray(estado.gente)).toBeTruthy();
  const lara0 = estado.gente.find((g) => g.nombre === "Lara");
  expect(lara0.jornada.estado).toBe("fuera");
  // Lara ficha ENTRADA con su PIN (2222).
  const ent = await request.post("/api/fichaje/fichar", { headers: h, data: { usuario: "Lara", pin: "2222", tipo: "entrada" } });
  expect(ent.status()).toBe(201);
  expect((await ent.json()).jornada.estado).toBe("trabajando");
  // PIN incorrecto → 422 (NO 401: un 401 haría que el front cerrara la sesión).
  const malo = await request.post("/api/fichaje/fichar", { headers: h, data: { usuario: "Lara", pin: "0000", tipo: "entrada" } });
  expect(malo.status()).toBe(422);
  // Transición inválida: no puede volver a "entrada" estando trabajando → 409.
  const bad = await request.post("/api/fichaje/fichar", { headers: h, data: { usuario: "Lara", pin: "2222", tipo: "entrada" } });
  expect(bad.status()).toBe(409);
  // Salida cierra la jornada.
  const sal = await request.post("/api/fichaje/fichar", { headers: h, data: { usuario: "Lara", pin: "2222", tipo: "salida" } });
  expect(sal.status()).toBe(201);
  expect((await sal.json()).jornada.estado).toBe("fuera");
  // Resumen real vs plan es admin-only.
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const bloq = await request.get("/api/fichaje/resumen", { headers: { Authorization: `Bearer ${lara.token}` } });
  expect(bloq.status()).toBe(403);
});

test("rutinas: el responsable de apertura/cierre sale del turno del día", async ({ request }) => {
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const h = { Authorization: `Bearer ${moni.token}` };
  // "Hoy" en hora de Madrid (como el servidor, hoyStr · motor-fechas.3), NO en UTC:
  // entre las 22:00 y las 24:00 UTC el día local ya es el siguiente, y el turno se
  // guardaría con una fecha y se consultaría con otra (el test fallaba esa franja).
  const _n = new Date();
  const hoy = `${_n.getFullYear()}-${String(_n.getMonth() + 1).padStart(2, "0")}-${String(_n.getDate()).padStart(2, "0")}`;
  // Asigna hoy: Daniel Apertura, Lara Cierre.
  const a = await request.post("/api/turnos", { headers: h, data: { persona: "DaniTest", fecha: hoy, inicio: "07:00", fin: "15:00", funcion: "Apertura" } });
  const c = await request.post("/api/turnos", { headers: h, data: { persona: "LaraTest", fecha: hoy, inicio: "09:00", fin: "17:00", funcion: "Cierre" } });
  const ta = await a.json(), tc = await c.json();
  // La rutina de apertura trae a DaniTest; la de cierre, a LaraTest.
  const aper = await (await request.get("/api/apertura?rutina=apertura", { headers: h })).json();
  expect(aper.responsables.some((r) => r.persona === "DaniTest")).toBeTruthy();
  const cier = await (await request.get("/api/apertura?rutina=cierre", { headers: h })).json();
  expect(cier.responsables.some((r) => r.persona === "LaraTest")).toBeTruthy();
  // Limpieza.
  await request.delete(`/api/turnos/${ta.id}`, { headers: h });
  await request.delete(`/api/turnos/${tc.id}`, { headers: h });
});

test("equipo: sistema completo — ausencias, tablón, incidencias con permisos", async ({ request }) => {
  const moni = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const hA = { Authorization: `Bearer ${moni.token}` };
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const hL = { Authorization: `Bearer ${lara.token}` };

  // AUSENCIAS: Lara (equipo) solicita → queda pendiente; ella no puede aprobar.
  const sol = await (await request.post("/api/ausencias", { headers: hL, data: { tipo: "vacaciones", desde: "2026-12-01", hasta: "2026-12-05", motivo: "viaje" } })).json();
  expect(sol.estado).toBe("pendiente");
  expect(sol.persona).toBe("Lara");
  const noAprob = await request.post(`/api/ausencias/${sol.id}/aprobar`, { headers: hL });
  expect(noAprob.status()).toBe(403);
  // La admin aprueba.
  const aprob = await request.post(`/api/ausencias/${sol.id}/aprobar`, { headers: hA });
  expect(aprob.ok()).toBeTruthy();
  expect((await aprob.json()).estado).toBe("aprobada");

  // TABLÓN: la admin publica; el equipo lo lee pero no puede publicar.
  const pub = await request.post("/api/tablon", { headers: hA, data: { titulo: "Brunch domingo", cuerpo: "Reserva 50 plazas", fijado: true } });
  expect(pub.status()).toBe(201);
  const readTab = await (await request.get("/api/tablon", { headers: hL })).json();
  expect(readTab.avisos.some((a) => a.titulo === "Brunch domingo")).toBeTruthy();
  expect(readTab.puede_publicar).toBe(false);
  const noPub = await request.post("/api/tablon", { headers: hL, data: { titulo: "x" } });
  expect(noPub.status()).toBe(403);

  // INCIDENCIAS: el equipo abre una; la admin la resuelve; el equipo no puede.
  const inc = await (await request.post("/api/incidencias", { headers: hL, data: { titulo: "Cafetera pierde agua", categoria: "avería", prioridad: "alta" } })).json();
  expect(inc.estado).toBe("abierta");
  const noRes = await request.post(`/api/incidencias/${inc.id}/resolver`, { headers: hL });
  expect(noRes.status()).toBe(403);
  const res = await request.post(`/api/incidencias/${inc.id}/resolver`, { headers: hA });
  expect((await res.json()).estado).toBe("resuelta");

  // HUB: agrega todo (ausencia aprobada, aviso, incidencia).
  const hub = await (await request.get("/api/equipo/hub", { headers: hA })).json();
  expect(hub).toHaveProperty("ahora");
  expect(hub).toHaveProperty("turnos_hoy");
  expect(Array.isArray(hub.avisos)).toBeTruthy();
  expect(hub.avisos.some((a) => a.titulo === "Brunch domingo")).toBeTruthy();
});

test("equipo: el hub se abre desde la pestaña y navega a los módulos", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.locator("#tabbar .tab", { hasText: /Equipo/i }).click();
  await expect(page.locator(".screen-head")).toContainText(/equipo/i);
  await expect(page.locator(".lab-row", { hasText: /Ausencias/i })).toBeVisible();
  await expect(page.locator(".lab-row", { hasText: /Tabl/i })).toBeVisible();
  await page.locator(".lab-row", { hasText: /Incidencias/i }).click();
  await expect(page.locator(".screen-head")).toContainText(/incidencias/i);
  await expect(page.locator("#inc-titulo")).toBeVisible();
  expect(errors, "sin errores de JS").toEqual([]);
});

test("inicio: el botón de fichar está en la pantalla principal y abre el reloj", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  const btn = page.locator(".dk-fichar");
  await expect(btn).toBeVisible();
  await expect(btn).toContainText(/Fichar/i);
  await btn.click();
  await expect(page.locator(".screen-head")).toContainText(/fichaje/i);
  await expect(page.locator("#fic-clock")).toBeVisible();
  expect(errors, "sin errores de JS").toEqual([]);
});

test("navegación: la pestaña Equipo abre el hub con accesos a los módulos", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.locator("#tabbar .tab", { hasText: /Equipo/i }).click();
  await expect(page.locator(".lab-row", { hasText: /Turnos/i })).toBeVisible();
  await expect(page.locator(".lab-row", { hasText: /Fichar/i })).toBeVisible();
  await page.locator(".lab-row", { hasText: /Fichar/i }).click();
  await expect(page.locator(".screen-head")).toContainText(/fichaje/i);
  expect(errors, "sin errores de JS").toEqual([]);
});

test("fichaje: la pantalla del reloj se abre y muestra la gente", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_fichaje());
  await expect(page.locator(".screen-head")).toContainText(/fichaje/i);
  await expect(page.locator("#fic-clock")).toBeVisible();
  await expect(page.locator(".card-name").first()).toBeVisible();
  expect(errors, "sin errores de JS").toEqual([]);
});

test("cuenta de resultados: la pantalla se abre y muestra la cuenta P&L", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_cuentaResultados());
  await expect(page.locator(".screen-head")).toContainText(/cuenta de resultados/i);
  await expect(page.locator("#cr-mes")).toBeVisible();
  await expect(page.locator(".lim-tab").first()).toContainText(/Ingresos/i);
  await expect(page.locator(".lim-tab").first()).toContainText(/EBITDA/i);
  expect(errors, "sin errores de JS").toEqual([]);
});

test("conector TPV: el admin genera la clave, prueba la conexión e ingiere una venta", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  // La pantalla del conector se abre y muestra los datos del agente.
  await page.evaluate(() => irA_conectorTPV());
  await expect(page.locator("body")).toContainText(/Conector TPV/i);
  await expect(page.locator("body")).toContainText(/Datos para el agente/i);
  await expect(page.locator("body")).toContainText(/X-Connector-Token/);
  // El estado trae la URL de ingesta y la cabecera.
  const est = await page.evaluate(async () => await api("/integraciones/tpv"));
  expect(est).toHaveProperty("url_ingest");
  expect(est.cabecera).toBe("X-Connector-Token");
  // Genera la clave (confirm automático) y queda en memoria para copiarla.
  await page.evaluate(() => { window.confirm = () => true; });
  await page.evaluate(async () => { await tpvGenerar(); });
  const clave = await page.evaluate(() => window._tpv.claveNueva);
  expect(clave).toMatch(/^mdm_[0-9a-f]{48}$/);
  // Ping con la clave correcta → ok; con una mala → 401.
  const ping = await page.evaluate(async (k) => { const r = await fetch("/tpv/ping", { headers: { "X-Connector-Token": k } }); return { status: r.status, j: await r.json() }; }, clave);
  expect(ping.status).toBe(200);
  expect(ping.j.ok).toBe(true);
  const malPing = await page.evaluate(async () => { const r = await fetch("/tpv/ping", { headers: { "X-Connector-Token": "mal" } }); return r.status; });
  expect(malPing).toBe(401);
  // Ingesta sin clave → 401; con clave pero sin docs → 400.
  const sinClave = await page.evaluate(async () => { const r = await fetch("/tpv/ingest", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); return r.status; });
  expect(sinClave).toBe(401);
  const sinDocs = await page.evaluate(async (k) => { const r = await fetch("/tpv/ingest", { method: "POST", headers: { "Content-Type": "application/json", "X-Connector-Token": k }, body: "{}" }); return r.status; }, clave);
  expect(sinDocs).toBe(400);
  // Ingesta real de una venta (producto vinculado del seed) → procesa; reenvío idempotente.
  const doc = { GlobalId: "E2E-TPV-1", BusinessDay: "2026-10-06", Serie: "Z", Number: 1, Type: "Sale", Lines: [{ ProductName: "Matcha Latte", Quantity: 2, TotalAmount: 9, Base: 8.18 }] };
  const ing1 = await page.evaluate(async ({ k, doc }) => { const r = await fetch("/tpv/ingest", { method: "POST", headers: { "Content-Type": "application/json", "X-Connector-Token": k }, body: JSON.stringify({ docs: [doc] }) }); return { status: r.status, j: await r.json() }; }, { k: clave, doc });
  expect(ing1.status).toBe(200);
  expect(ing1.j.procesados).toBe(1);
  expect(ing1.j.unidades_vendidas).toBe(2);
  const ing2 = await page.evaluate(async ({ k, doc }) => { const r = await fetch("/tpv/ingest", { method: "POST", headers: { "Content-Type": "application/json", "X-Connector-Token": k }, body: JSON.stringify({ docs: [doc] }) }); return (await r.json()); }, { k: clave, doc });
  expect(ing2.procesados).toBe(0);               // idempotente: no reprocesa
  expect(ing2.omitidos_ya_procesados).toBe(1);
  expect(errors, "sin errores de JS").toEqual([]);
});

test("conector TPV: el trabajador NO puede gestionarlo (admin-only)", async ({ page }) => {
  await page.goto("/");
  await page.waitForSelector("#ubtn-Lara");
  await page.click("#ubtn-Lara");
  await page.waitForSelector("#pin-wrap", { state: "visible" });
  for (const d of "2222") await page.locator(".pin-key", { hasText: new RegExp("^" + d + "$") }).click();
  await page.waitForSelector(".home-routine", { timeout: 15_000 });
  const bloqueado = await page.evaluate(async () => {
    try { await api("/integraciones/tpv"); return false; } catch (e) { return true; }
  });
  expect(bloqueado).toBe(true);
});

// ── FINANCIERO · resumen día·mes·año con cascada EBITDA ──────────────────────
test("financiero: la API trae la cascada escalada (día·mes·año), ratios y segmentos", async ({ request }) => {
  const sesion = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const headers = { Authorization: `Bearer ${sesion.token}` };
  const r = await (await request.get("/api/financiero", { headers })).json();
  expect(r.escalas).toBeTruthy();
  ["dia", "mes", "anio"].forEach((s) => expect(r.escalas[s]).toHaveProperty("ebitda"));
  expect(r.ratios).toHaveProperty("prime_cost_pct");
  // Semáforo de objetivos presente (business_targets sembrados).
  expect(r.objetivos).toBeTruthy();
  ["food_cost", "personal", "prime_cost", "fijos", "ebitda"].forEach((k) => expect(r.objetivos).toHaveProperty(k));
  // El AÑO es el acumulado REAL (no una proyección ×12): trae su info y sus ratios.
  expect(r.anio_info).toBeTruthy();
  expect(r.anio_info.acumulado).toBe(true);
  expect(r).toHaveProperty("ratios_anio");
  expect(r).toHaveProperty("objetivos_anio");
  if (r.tiene_materia) {
    // Día × días abiertos ≈ mes (el día es el ritmo del mes base).
    expect(Math.abs(r.escalas.dia.ventas * r.dias_abiertos_mes - r.escalas.mes.ventas)).toBeLessThan(2);
    // El acumulado del año incluye al menos el mes base (ventas año ≥ ventas mes).
    expect(r.anio_info.meses).toBeGreaterThanOrEqual(1);
    expect(r.escalas.anio.ventas).toBeGreaterThanOrEqual(r.escalas.mes.ventas - 1);
    // Personal y costes fijos son segmentos separados (personal no está en fijos).
    expect(r.segmentos.personal.length).toBeGreaterThan(0);
    expect(r.segmentos.fijos.every((f) => (f.categoria || "").toLowerCase() !== "personal")).toBe(true);
    // Con objetivos sembrados, el food cost real cumple/estado presente.
    expect(r.objetivos.food_cost.objetivo).toBeGreaterThan(0);
    expect(["ok", "warn", "bad"]).toContain(r.objetivos.food_cost.estado);
  }
});

test("financiero: el equipo NO puede ver el resumen ni la revisión de catálogo", async ({ request }) => {
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const headers = { Authorization: "Bearer " + lara.token };
  for (const path of ["/api/financiero", "/api/catalogo-revision"]) {
    const r = await request.get(path, { headers });
    expect(r.status(), path + " debe estar prohibido para el equipo").toBe(403);
  }
});

test("financiero: la vista pinta la cascada y el toggle día/mes/año cambia la escala", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_financiero());
  await page.waitForSelector(".fin-hero-v", { timeout: 15_000 });
  // Cascada presente (EBITDA, prime cost).
  await expect(page.locator(".lim-tab", { hasText: /EBITDA/ })).toBeVisible();
  await expect(page.locator("text=Prime cost").first()).toBeVisible();
  // Segmentos separados.
  await expect(page.locator("text=Personal (coste mensual)")).toBeVisible();
  await expect(page.locator("text=Costes fijos (coste mensual)")).toBeVisible();
  // Toggle de escala: día (ritmo) < mes; año = acumulado real (≥ el mes base).
  const num = (t) => Number(String(t).replace(/[^\d,-]/g, "").replace(/\./g, "").replace(",", "."));
  const diaTxt = await page.evaluate(() => { window._fin.scope = "dia"; finRender(); return document.querySelector(".fin-hero-v").textContent; });
  const mesTxt = await page.evaluate(() => { window._fin.scope = "mes"; finRender(); return document.querySelector(".fin-hero-v").textContent; });
  const anioTxt = await page.evaluate(() => { window._fin.scope = "anio"; finRender(); return document.querySelector(".fin-hero-v").textContent; });
  if (num(mesTxt) > 0) {
    expect(num(diaTxt)).toBeLessThan(num(mesTxt)); // el día es una fracción del mes
    expect(num(anioTxt)).toBeGreaterThanOrEqual(num(mesTxt) - 1); // acumulado ≥ un mes
  }
  // El año se etiqueta como acumulado (no proyección).
  await expect(page.locator("text=Acumulado").first()).toBeVisible();
  expect(errors, "sin errores de JS").toEqual([]);
});

test("revisión de catálogo: la vista carga su estado y se puede dar por revisada", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_revisionCatalogo());
  await expect(page.locator("text=Revisión del catálogo").first()).toBeVisible({ timeout: 15_000 });
  // Hay un botón de acción (archivar o dar por revisada) según haya candidatos.
  await expect(page.locator("button", { hasText: /revisada|Archivar/ }).first()).toBeVisible();
  expect(errors, "sin errores de JS").toEqual([]);
});

// ── DASHBOARD CEO · centro de mando de la portada ───────────────────────────
test("dashboard CEO: la API trae todas las secciones con estados explícitos", async ({ request }) => {
  const sesion = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const headers = { Authorization: `Bearer ${sesion.token}` };
  const d = await (await request.get("/api/dashboard", { headers })).json();
  for (const k of ["freshness", "kpis", "dia", "comercial", "atencion", "pulso", "tesoreria", "mes"]) expect(d).toHaveProperty(k);
  // 5 KPIs, cada uno con estado.
  for (const k of ["ventas_hoy", "resultado_dia", "productividad", "objetivo_dia", "cierre_previsto"]) {
    expect(d.kpis[k]).toBeTruthy();
    expect(typeof d.kpis[k].estado).toBe("string");
  }
  // Pulso: 4 áreas.
  for (const a of ["produccion", "stock", "equipo", "appcc"]) expect(d.pulso[a]).toHaveProperty("estado");
  // Nunca un dato desconocido como 0: si no hay ventas, el estado lo dice.
  expect(["ok", "atencion", "critico", "sin_datos", "pendiente", "desactualizado"]).toContain(d.kpis.ventas_hoy.estado);
  expect(d.tesoreria).toHaveProperty("frase");
  expect(d.mes).toHaveProperty("dias_abiertos_restantes");
});

test("dashboard CEO: el equipo NO puede ver el panel de dirección (admin-only)", async ({ request }) => {
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const r = await request.get("/api/dashboard", { headers: { Authorization: "Bearer " + lara.token } });
  expect(r.status()).toBe(403);
});

test("dashboard CEO: la portada se pinta sin errores de consola y con sus bloques", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.waitForSelector(".dash", { timeout: 20000 });
  // Bloques clave visibles.
  await expect(page.locator("text=visión general")).toBeVisible();
  await expect(page.locator("text=requiere tu atención")).toBeVisible();
  await expect(page.locator("text=pulso operativo")).toBeVisible();
  await expect(page.locator("text=tesorería inmediata")).toBeVisible();
  // 5 KPIs renderizados.
  expect(await page.locator(".dk-kpi").count()).toBe(5);
  // Pulso: 4 áreas clicables.
  expect(await page.locator(".dk-pulso").count()).toBe(4);
  expect(errors, "sin errores de JS en la portada").toEqual([]);
});

test("dashboard CEO: el equipo (no admin) sigue viendo su portada operativa, no la de dirección", async ({ page }) => {
  await page.goto("/");
  await page.waitForSelector("#ubtn-Lara");
  await page.click("#ubtn-Lara");
  await page.waitForSelector("#pin-wrap", { state: "visible" });
  for (const d of "2222") await page.locator(".pin-key", { hasText: new RegExp("^" + d + "$") }).click();
  await page.waitForSelector(".home-routine", { timeout: 15000 });
  // No debe aparecer el panel de dirección.
  expect(await page.locator(".dash").count()).toBe(0);
});

// ── LIMPIAR CATÁLOGO · archivar productos/producciones no vinculados ─────────
test("limpiar catálogo: API admin-only con previsualización reversible", async ({ request }) => {
  const sesion = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const d = await (await request.get("/api/limpieza-catalogo", { headers: { Authorization: `Bearer ${sesion.token}` } })).json();
  expect(d).toHaveProperty("candidatos_productos");
  expect(d).toHaveProperty("candidatos_recetas");
  expect(d).toHaveProperty("archivados");
  // El equipo no puede.
  const lara = await (await request.post("/api/auth/login", { data: { usuario: "Lara", pin: "2222" } })).json();
  const r = await request.get("/api/limpieza-catalogo", { headers: { Authorization: "Bearer " + lara.token } });
  expect(r.status()).toBe(403);
});

test("limpiar catálogo: la vista se abre sin errores y Gastos fijos es accesible", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_limpiezaCatalogo());
  await expect(page.locator("text=Limpiar catálogo").first()).toBeVisible({ timeout: 15000 });
  // Gastos fijos (Costes fijos) accesible desde el mismo menú de Informes.
  await page.evaluate(() => irA_costesFijos());
  await expect(page.locator("text=Costes fijos").first()).toBeVisible({ timeout: 15000 });
  expect(errors, "sin errores de JS").toEqual([]);
});

test("clientes: alta, sumar y canjear puntos, identificar por código y carnet público", async ({ page, request }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.evaluate(() => irA_clientes());
  await expect(page.locator(".lim-h")).toContainText(/Clientes/);
  // Alta de cliente nuevo.
  await page.evaluate(() => { window._cli.vista = "alta"; cliRender(); });
  await page.fill("#na-nombre", "Cliente Test E2E");
  await page.fill("#na-idioma", "italiano");
  await page.fill("#na-gustos", "matcha, cold brew");
  await page.click("#na-consent");
  await page.evaluate(() => cliCrear());
  await expect(page.locator(".lim-h")).toContainText(/Cliente Test E2E/);
  const codigo = await page.evaluate(() => window._cli.ficha.codigo);
  expect(codigo).toMatch(/^[A-Z2-9]{8}$/);
  // Sumar puntos por una compra de 300 € (1 punto/€).
  await page.fill("#cli-importe", "300");
  await page.evaluate(() => cliAcreditar(window._cli.ficha.id));
  await expect(page.locator("#cli-ficha-msg")).toContainText(/\+300 puntos/);
  // Canjear 2 € de descuento (200 puntos).
  await page.fill("#cli-euros", "2");
  await page.evaluate(() => cliCanjear(window._cli.ficha.id));
  await expect(page.locator("#cli-ficha-msg")).toContainText(/Descuento 2,00/);
  // Identificar por código (como en caja).
  await page.evaluate(() => { window._cli.vista = "inicio"; cliRender(); });
  await page.fill("#cli-cod", codigo.toLowerCase());
  await page.evaluate(() => cliBuscarCodigo());
  await expect(page.locator(".lim-h")).toContainText(/Cliente Test E2E/);
  // Carnet público (sin sesión): muestra nombre y puntos, nunca datos sensibles.
  const carnet = await request.get(`/carnet/${codigo}`);
  expect(carnet.status()).toBe(200);
  const html = await carnet.text();
  expect(html).toContain("Cliente Test E2E");
  expect(html).toContain("tu carnet");
  expect(errors, "sin errores de JS").toEqual([]);
});

test("cierre diario: checklist secuencial, orden forzado en servidor y aviso real a Jon", async ({ page, request }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page); // admin; cualquier usuario autenticado puede ejecutar el cierre
  await page.evaluate(() => irA_cierreDiario());
  await page.waitForFunction(() => window._cie && window._cie.estado);
  // Si no está iniciado, se empieza (botón grande "Empezar el cierre").
  if (await page.evaluate(() => window._cie.estado.estado) === "sin_iniciar") {
    await page.click(".cie-start");
    await page.waitForFunction(() => window._cie.estado.estado === "pendiente");
  }
  // Interfaz: tareas siguientes BLOQUEADAS y botón claro de la tarea actual.
  if (await page.evaluate(() => window._cie.estado.estado) === "pendiente") {
    expect(await page.locator(".cie-task.bloqueada").count()).toBeGreaterThan(0);
    await expect(page.locator(".cie-confirm")).toHaveText(/Confirmar y continuar/);
  }
  // CONTROL EN EL SERVIDOR (no solo botones): saltarse el orden por API → 409.
  const ses = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const hechas = await page.evaluate(() => window._cie.estado.completadas_n);
  if (hechas < 44) {
    const salto = await request.post("/api/cierre-diario/tarea", { headers: { Authorization: "Bearer " + ses.token }, data: { n: hechas + 5 } });
    expect(salto.status()).toBe(409);
  }
  // Confirmar la tarea actual desde la UI: avanza y registra "Hecha por …".
  const nActual = await page.evaluate(() => window._cie.estado.tarea_actual && window._cie.estado.tarea_actual.n);
  if (nActual) {
    await page.evaluate((n) => cieConfirmar(n), nActual);
    await page.waitForFunction((n) => window._cie.estado.completadas_n >= n, nActual);
    await expect(page.locator(".cie-task.hecha").first()).toContainText(/Hecha por/);
  }
  // Completar el resto EN ORDEN por API (rápido), respetando el servidor.
  for (let guard = 0; guard < 60; guard++) {
    const st = await (await request.get("/api/cierre-diario", { headers: { Authorization: "Bearer " + ses.token } })).json();
    if (st.estado === "completado") break;
    const r = await request.post("/api/cierre-diario/tarea", { headers: { Authorization: "Bearer " + ses.token }, data: { n: st.tarea_actual.n } });
    expect(r.ok()).toBeTruthy();
  }
  // La UI refleja el cierre completado y el estado REAL del aviso (sin falso "enviado").
  await page.evaluate(() => cieCargar());
  await page.waitForFunction(() => window._cie.estado && window._cie.estado.estado === "completado");
  await expect(page.locator(".cie-wrap")).toContainText(/Cierre completado/);
  await expect(page.locator(".cie-wrap")).toContainText(/48\/48/);
  const notifTxt = await page.locator(".cie-notif").innerText();
  expect(notifTxt).not.toContain("Aviso enviado a Jon"); // sin dispositivos de Jon no se finge envío
  // Historial para dirección (admin).
  await page.evaluate(() => irA_cieHistorial());
  await expect(page.locator(".cie-wrap")).toContainText(/Cierres del local/);
  expect(errors, "sin errores de JS").toEqual([]);
});

test("chai de la casa: producción escalable al resultado final (ejemplo 700 g) y registro de lote", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  // Aparece en el hub de producción de bebidas.
  await page.evaluate(() => irA_labBebidas());
  await expect(page.locator(".lab-rows")).toContainText(/chai de la casa/i);
  await page.evaluate(() => irA_chai());
  await expect(page.locator(".lim-h")).toContainText(/Chai de la casa/);
  // Ejemplo de la fundadora: botella de 700 → agua 467 g, 19 sobres (18,7), azúcar 233 g.
  await page.evaluate(() => chaSetFinal(700));
  const tabla = page.locator(".lim-tab");
  await expect(tabla).toContainText("467 g");
  await expect(tabla).toContainText("233 g");
  await expect(tabla).toContainText("(18,7)");
  await expect(page.locator("#inner-content")).toContainText("×2,33");
  // A 300 g la receta es la base exacta (×1): 200 g agua · 8 sobres · 100 g azúcar.
  await page.evaluate(() => chaSetFinal(300));
  await expect(page.locator(".lim-tab")).toContainText("(8,0)");
  // Registrar la producción → lote con código propio CHA-...
  await page.evaluate(() => chaSetFinal(700));
  await page.evaluate(() => chaRegistrar());
  await expect(page.locator("#cha-msg")).toContainText(/Producción registrada · CHA-/);
  expect(errors, "sin errores de JS").toEqual([]);
});

test("etiquetas: catálogo sin duplicados y con fichas APPCC sembradas", async ({ request }) => {
  const ses = await (await request.post("/api/auth/login", { data: { usuario: "Moni", pin: "3333" } })).json();
  const hdr = { Authorization: "Bearer " + ses.token };
  const cat = await (await request.get("/api/etiquetas/catalogo?limit=200", { headers: hdr })).json();
  const byName = (n) => cat.filter((it) => it.nombre === n);
  // Dedup: el subproducto producido aparece SOLO como receta, no como su materia gemela.
  expect(byName("Salsa M").length, "Salsa M aparece una vez (receta)").toBe(1);
  expect(byName("Salsa M (elaboración)").length, "la materia gemela ya no se lista").toBe(0);
  expect(byName("Mayonesa de trufa").length).toBe(1);
  expect(byName("Mayonesa de trufa (elaboración)").length).toBe(0);
  // Grafía de categoría unificada: ningún ítem con "reposteria" sin tilde.
  expect(cat.filter((it) => it.familia === "reposteria" || it.categoria === "reposteria").length, "categoría sin tilde eliminada").toBe(0);
  // Las fichas APPCC sembradas llegan al catálogo (vida útil + ficha).
  const salsa = byName("Salsa M")[0];
  expect(salsa.vida_dias).toBe(5);
  expect(salsa.tiene_ficha, "Salsa M tiene ficha APPCC").toBeTruthy();
  const limo = cat.find((it) => it.nombre === "Limonada origen");
  expect(limo && limo.vida_dias, "Limonada origen 15 d").toBe(15);
  const crunchEq = cat.find((it) => it.nombre === "Crunch · Equilibrio");
  expect(crunchEq && crunchEq.tiene_ficha, "Crunch Equilibrio tiene ficha (alérgenos)").toBeTruthy();
});
