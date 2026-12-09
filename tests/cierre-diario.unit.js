// CIERRE DIARIO · checklist secuencial de 48 tareas. Cubre los 7 puntos de
// validación del encargo: orden forzado en servidor, recuperación de progreso,
// usuario real + hora de servidor, no-doble-avance con dos sesiones, fin solo con
// 48/48, notificación idempotente a Jon, y detalle completo para Jon (admin).
// Ejecutar: node tests/cierre-diario.unit.js
const assert = require("assert");
const store = require("../backend/data-store");
const cierre = require("../backend/cierre-diario");
const notify = require("../backend/cierre-notify");
const push = require("../backend/push");
const tareas = require("../backend/cierre-tareas");
const router = require("../backend/routes/cierre-diario");

let fallos = 0;
async function test(n, fn) { try { await fn(); console.log("  ✓ " + n); } catch (e) { fallos++; console.error("  ✗ " + n + "\n    " + (e && e.stack || e)); } }

function reset() {
  store.writeAll("cierres_diarios", []);
  store.writeAll("config", []);
  store.writeAll("push_subs", []);
  store.writeAll("usuarios", []);
}
function ctx(nombre, key, rol) {
  return { user: { key: key || nombre, nombre }, iat: Math.floor(Date.now() / 1000), esAdmin: rol === "admin" };
}
// Handler de ruta sin HTTP (como en clientes.unit.js).
function handler(method, path) {
  const layer = router.stack.find((l) => l.route && l.route.path === path && l.route.methods[method]);
  assert.ok(layer, `ruta ${method} ${path} no encontrada`);
  const st = layer.route.stack; return st[st.length - 1].handle;
}
function fakeRes() { return { _status: 200, _json: null, status(c) { this._status = c; return this; }, json(x) { this._json = x; return this; } }; }

(async () => {
  console.log("cierre diario · checklist secuencial");

  // ── 5 · El cierre solo termina con las 48 tareas; antes sigue pendiente ──────
  await test("la lista tiene exactamente 48 tareas en 9 bloques, con el aviso del baño", () => {
    assert.strictEqual(tareas.TOTAL, 48, "48 tareas");
    assert.strictEqual(tareas.BLOQUES.length, 9, "9 bloques");
    const bano = tareas.BLOQUES.find((b) => b.bloque === "Baño");
    assert.match(bano.aviso, /No mezclar lej[ií]a/i, "aviso fijo del baño");
    assert.strictEqual(tareas.TAREAS[0].texto.slice(0, 20), "Desmontar las mesas ".slice(0, 20));
    assert.strictEqual(tareas.TAREAS[47].texto, "Llamar a Jon para confirmar el cierre.");
  });

  // ── 1 · No se puede completar fuera de orden (control en SERVIDOR) ───────────
  await test("rechaza completar una tarea fuera de orden (n=3 con 0 hechas) → 409", async () => {
    reset();
    await cierre.iniciar(ctx("Lara", "Lara", "equipo"));
    let err = null;
    try { await cierre.completar(ctx("Lara", "Lara", "equipo"), 3); } catch (e) { err = e; }
    assert.ok(err, "debe lanzar");
    assert.strictEqual(err.status, 409);
    assert.strictEqual(err.esperada, 1, "la tarea que toca es la 1");
    assert.strictEqual(cierre.estado(ctx("Lara")).completadas_n, 0, "no avanzó nada");
  });

  await test("rechaza saltar hacia adelante (n=2 tras hacer la 1) y exige la 2 real", async () => {
    reset();
    const c = ctx("Lara", "Lara", "equipo");
    await cierre.iniciar(c);
    await cierre.completar(c, 1);
    let err = null;
    try { await cierre.completar(c, 3); } catch (e) { err = e; } // saltarse la 2
    assert.ok(err && err.status === 409, "409 al saltar");
    const st = await cierre.completar(c, 2); // la 2 sí
    assert.strictEqual(st.completadas_n, 2);
  });

  await test("exige iniciar antes de completar (sin doc → 409)", async () => {
    reset();
    let err = null;
    try { await cierre.completar(ctx("Lara", "Lara", "equipo"), 1); } catch (e) { err = e; }
    assert.ok(err && err.status === 409, "409 si no se ha iniciado");
  });

  // ── 3 · Cada confirmación guarda el USUARIO REAL y la HORA DEL SERVIDOR ──────
  await test("cada tarea registra el usuario autenticado (no uno a mano) y la hora del servidor", async () => {
    reset();
    const c = ctx("Daniel", "Daniel", "equipo");
    const t0 = Date.now();
    await cierre.iniciar(c);
    await cierre.completar(c, 1);
    const st = cierre.estado(c);
    const t1 = st.bloques[0].tareas[0];
    assert.strictEqual(t1.estado, "hecha");
    assert.strictEqual(t1.usuario_nombre, "Daniel", "registra el usuario autenticado");
    assert.ok(t1.completada_en && t1.completada_en.iso, "guarda hora ISO del servidor");
    const ms = new Date(t1.completada_en.iso).getTime();
    assert.ok(ms >= t0 - 2000 && ms <= Date.now() + 2000, "la hora es del servidor (ahora)");
    assert.match(t1.completada_en.texto, /\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/, "se muestra DD/MM/YYYY HH:MM (Madrid)");
    // El inicio de sesión viene de req.user.iat (hora del servidor), no del cliente.
    assert.ok(st.inicio_sesion && st.inicio_sesion.iso, "expone inicio de sesión del servidor");
  });

  await test("si otro usuario continúa el cierre, cada tarea guarda QUIÉN la completó", async () => {
    reset();
    const lara = ctx("Lara", "Lara", "equipo"), dani = ctx("Daniel", "Daniel", "equipo");
    await cierre.iniciar(lara);
    await cierre.completar(lara, 1);
    await cierre.completar(dani, 2); // releva otro usuario
    const st = cierre.estado(lara);
    assert.strictEqual(st.bloques[0].tareas[0].usuario_nombre, "Lara");
    assert.strictEqual(st.bloques[0].tareas[1].usuario_nombre, "Daniel");
    assert.deepStrictEqual(st.iniciado_por, { key: "Lara", nombre: "Lara" }, "el responsable que INICIÓ queda registrado");
  });

  // ── 2 · El progreso se recupera (vive en el servidor) ───────────────────────
  await test("el progreso se recupera: un GET de estado nuevo refleja lo ya hecho", async () => {
    reset();
    const c = ctx("Lara", "Lara", "equipo");
    await cierre.iniciar(c);
    for (let i = 1; i <= 5; i++) await cierre.completar(c, i);
    // Simula recargar la app / reconectar: estado totalmente nuevo desde el servidor.
    const st = cierre.estado(ctx("Lara", "Lara", "equipo"));
    assert.strictEqual(st.completadas_n, 5);
    assert.strictEqual(st.tarea_actual.n, 6, "retoma en la tarea 6");
    assert.strictEqual(st.estado, "pendiente");
  });

  // ── 4 · Dos sesiones NO provocan avances duplicados ─────────────────────────
  await test("dos sesiones confirmando la misma tarea a la vez: solo una avanza", async () => {
    reset();
    const a = ctx("Lara", "Lara", "equipo"), b = ctx("Daniel", "Daniel", "equipo");
    await cierre.iniciar(a);
    // Lanza las dos "a la vez" (la sección crítica es síncrona: la 2ª ya ve la 1ª).
    let err = null;
    const p1 = cierre.completar(a, 1);
    const p2 = cierre.completar(b, 1).catch((e) => { err = e; return null; });
    await Promise.all([p1, p2]);
    assert.ok(err && err.status === 409, "la segunda confirmación de la misma tarea se rechaza");
    assert.strictEqual(cierre.estado(a).completadas_n, 1, "solo avanzó una vez (no duplica)");
  });

  // ── 5 · Solo termina con las 48; al completar la 48 → completado ────────────
  await test("completar las 48 en orden: estado completado, duración y responsable final", async () => {
    reset();
    const c = ctx("Lara", "Lara", "equipo");
    await cierre.iniciar(c);
    let st;
    for (let i = 1; i <= 48; i++) {
      st = await cierre.completar(c, i);
      if (i < 48) assert.strictEqual(st.estado, "pendiente", `tras ${i} sigue pendiente`);
    }
    assert.strictEqual(st.estado, "completado");
    assert.strictEqual(st.completadas_n, 48);
    assert.ok(st.completado_en && st.completado_en.iso, "sella hora de finalización del servidor");
    assert.ok(st.duracion_texto, "calcula duración total");
    assert.deepStrictEqual(st.completado_por, { key: "Lara", nombre: "Lara" });
    // No se puede volver a completar un cierre ya terminado.
    let err = null; try { await cierre.completar(c, 1); } catch (e) { err = e; }
    assert.ok(err && err.status === 409, "cierre completado no admite más tareas");
  });

  // ── 6 · Notificación a Jon: se genera al terminar y los reintentos NO duplican ─
  await test("al terminar se genera el aviso a Jon; con confirmación real queda 'enviada' y no se reenvía", async () => {
    reset();
    store.writeAll("usuarios", [{ id: "Jon", key: "Jon", nombre: "Jon", rol: "admin" }]);
    // Simula que Jon SÍ tiene dispositivo (confirmación real del sistema): 1 enviado.
    let envios = 0;
    const real = push.enviarAUsuario;
    push.enviarAUsuario = async () => { envios++; return { enviados: 1, fallidos: 0, total: 1, eliminados: 0, sin_dispositivos: false, ultimo_error: null }; };
    try {
      const c = ctx("Lara", "Lara", "equipo");
      await cierre.iniciar(c);
      for (let i = 1; i <= 48; i++) await cierre.completar(c, i);
      const id = cierre.docId(cierre.hoy());
      let st = cierre.detalle(id);
      assert.strictEqual(st.notif.estado, "enviada", "queda enviada con confirmación real");
      assert.strictEqual(st.notif.push_enviados, 1);
      assert.strictEqual(st.notif.destinatario_key, "Jon", "dirigido a la cuenta real de Jon");
      assert.strictEqual(envios, 1, "un solo envío");
      // Reintentar NO vuelve a enviar (idempotente) y no deja trabajos colgando.
      await notify.notificar(id);
      assert.strictEqual(envios, 1, "no se reenvía una vez enviada");
      assert.strictEqual(notify.leerJobs().length, 0, "no quedan trabajos de reintento");
    } finally { push.enviarAUsuario = real; }
  });

  await test("si Jon no tiene dispositivo, NO se finge enviada: queda 'sin_destino' y reintento en cola", async () => {
    reset();
    store.writeAll("usuarios", [{ id: "Jon", key: "Jon", nombre: "Jon", rol: "admin" }]);
    const real = push.enviarAUsuario;
    push.enviarAUsuario = async () => ({ enviados: 0, fallidos: 0, total: 0, eliminados: 0, sin_dispositivos: true, ultimo_error: null });
    try {
      const c = ctx("Lara", "Lara", "equipo");
      await cierre.iniciar(c);
      for (let i = 1; i <= 48; i++) await cierre.completar(c, i);
      const id = cierre.docId(cierre.hoy());
      const st = cierre.detalle(id);
      assert.strictEqual(st.notif.estado, "sin_destino", "no miente: no hay canal con la app cerrada");
      assert.notStrictEqual(st.notif.estado, "enviada");
      assert.ok(notify.leerJobs().some((j) => j.cierre_id === id), "deja un reintento en cola");
    } finally { push.enviarAUsuario = real; notify.leerJobs().forEach(() => {}); store.writeAll("config", []); }
  });

  await test("el destinatario es la cuenta REAL de Jon (no inventada); override por config", () => {
    reset();
    store.writeAll("usuarios", [{ id: "Jon", key: "Jon", nombre: "Jon", rol: "admin" }, { id: "Moni", key: "Moni", nombre: "Mónica", rol: "admin" }]);
    assert.strictEqual(notify.destinatario().key, "Jon", "identifica a Jon entre los usuarios");
    store.insert("config", { id: "cierre_aviso_destinatario_key", valor: "Moni" });
    assert.strictEqual(notify.destinatario().key, "Moni", "config puede redirigir el destinatario");
  });

  // ── 7 · Jon (admin) puede consultar el detalle completo; el equipo no el historial ─
  await test("detalle de admin: las 48 tareas con su usuario y hora; historial admin-only", async () => {
    reset();
    const c = ctx("Lara", "Lara", "equipo");
    await cierre.iniciar(c);
    for (let i = 1; i <= 10; i++) await cierre.completar(c, i);
    const id = cierre.docId(cierre.hoy());
    const d = cierre.detalle(id);
    assert.strictEqual(d.tareas_detalle.length, 48, "las 48 en el detalle");
    assert.strictEqual(d.tareas_detalle[0].usuario_nombre, "Lara");
    assert.ok(d.tareas_detalle[0].completada_en.iso, "con hora");
    assert.strictEqual(d.tareas_detalle[10].hecha, false, "la 11 aún no hecha");
    // Historial: el equipo NO (403); admin SÍ.
    let res = fakeRes();
    handler("get", "/historial")({ user: { rol: "equipo", nombre: "Lara", key: "Lara" }, query: {} }, res, () => {});
    assert.strictEqual(res._status, 403, "equipo no ve el historial");
    res = fakeRes();
    handler("get", "/historial")({ user: { rol: "admin", nombre: "Jon", key: "Jon" }, query: {} }, res, () => {});
    assert.strictEqual(res._status, 200, "admin sí");
    assert.ok(Array.isArray(res._json) && res._json.length >= 1, "lista cierres");
  });

  console.log(fallos ? `\n✗ ${fallos} fallo(s) en cierre diario` : "\ncierre diario: OK");
  process.exit(fallos ? 1 : 0);
})();
