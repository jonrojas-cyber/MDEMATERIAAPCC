// MOTOR DEL CIERRE DIARIO · checklist secuencial, obligatorio y en orden.
//
// Reglas (todas forzadas en SERVIDOR, no solo en la interfaz):
//  · Las 48 tareas se completan EN ORDEN: la tarea n solo si ya están las n-1.
//  · Cada confirmación registra el USUARIO AUTENTICADO (req.user) y la HORA DEL
//    SERVIDOR (ISO/UTC guardado; se muestra en Europe/Madrid). Nunca un nombre a mano.
//  · El cierre solo termina con las 48 hechas; al confirmar la 48 se marca completado
//    y se dispara el aviso a Jon (módulo cierre-notify, con reintento idempotente).
//  · Un documento por DÍA (id "cie-YYYY-MM-DD", día local de Málaga) → evita duplicados.
//  · Seguridad ante sesiones concurrentes: la comprobación de orden y la escritura se
//    hacen de forma SÍNCRONA (sin await en medio); como Node ejecuta JS en un solo
//    hilo, dos peticiones no pueden colar el mismo paso dos veces.
//  · El progreso vive en el servidor: recargar o reconectar lo recupera entero.

const store = require("./data-store");
const tz = require("./tz");
const tareas = require("./cierre-tareas");
const notify = require("./cierre-notify");

const ENTIDAD = "cierres_diarios";
const TOTAL = tareas.TOTAL;

function hoy() {
  return tz.fechaLocal(new Date());
}
function docId(fecha) {
  return "cie-" + fecha;
}
function getDoc(fecha) {
  return store.findById(ENTIDAD, docId(fecha)) || null;
}
function nHechas(doc) {
  return doc && doc.completadas ? Object.keys(doc.completadas).length : 0;
}

// ── Decorar: el estado completo que consume la pantalla ──────────────────────
function h(iso) { return iso ? { iso, texto: tz.fechaHora(iso) } : null; }
// Decora el estado de la notificación con la hora de envío ya formateada (Madrid).
function decorarNotif(notif) {
  if (!notif) return { estado: "pendiente" };
  return Object.assign({}, notif, { enviada_en_texto: notif.enviada_en ? tz.fechaHora(notif.enviada_en) : null });
}

function decorar(doc, ctx) {
  ctx = ctx || {};
  const user = ctx.user || {};
  const fecha = (doc && doc.fecha) || ctx.fecha || hoy();
  const hechas = nHechas(doc);
  const completado = !!doc && doc.estado === "completado";
  const estado = !doc ? "sin_iniciar" : doc.estado;

  // Bloques con el estado de cada tarea (hecha / actual / bloqueada).
  const actualN = completado ? null : hechas + 1;
  const bloques = tareas.BLOQUES.map((blk, bi) => ({
    bloque: blk.bloque,
    aviso: blk.aviso || "",
    tareas: tareas.TAREAS.filter((t) => t.bloque_idx === bi).map((t) => {
      const c = doc && doc.completadas ? doc.completadas[t.n] : null;
      let st = "bloqueada";
      if (c) st = "hecha";
      else if (t.n === actualN) st = "actual";
      return {
        n: t.n, texto: t.texto,
        estado: st,
        usuario_nombre: c ? c.usuario_nombre : null,
        completada_en: c ? h(c.en) : null,
      };
    }),
  }));

  const tareaActual = actualN ? tareas.tareaPorN(actualN) : null;

  return {
    fecha,
    id: docId(fecha),
    estado,                                   // sin_iniciar | pendiente | completado
    total: TOTAL,
    completadas_n: hechas,
    // Usuario autenticado y su inicio de sesión (hora del servidor, de req.user.iat).
    usuario: { key: user.key || null, nombre: user.nombre || null },
    inicio_sesion: ctx.iat ? h(new Date(ctx.iat * 1000).toISOString()) : null,
    iniciado_por: doc ? doc.iniciado_por || null : null,
    iniciado_en: doc ? h(doc.iniciado_en) : null,
    completado_por: completado ? doc.completado_por || null : null,
    completado_en: completado ? h(doc.completado_en) : null,
    duracion_ms: completado ? doc.duracion_ms || null : null,
    duracion_texto: completado ? tz.duracion(doc.duracion_ms) : null,
    tarea_actual: tareaActual ? { n: tareaActual.n, bloque: tareaActual.bloque, texto: tareaActual.texto, aviso: tareaActual.aviso || "" } : null,
    incidencias: (doc && doc.incidencias) || "",
    incidencias_por: (doc && doc.incidencias_por) || null,
    bloques,
    notif: completado ? decorarNotif(doc.notif) : null,
    servidor_ahora: h(new Date().toISOString()),
    es_admin: !!ctx.esAdmin,
  };
}

// ── Operaciones ──────────────────────────────────────────────────────────────

// Estado del cierre de un día (hoy por defecto).
function estado(ctx, fecha) {
  fecha = fecha || hoy();
  return decorar(getDoc(fecha), Object.assign({}, ctx, { fecha }));
}

// Inicia el cierre de hoy si no existe (registra responsable + hora de servidor).
// Idempotente: si ya hay cierre (pendiente o completado) devuelve el estado actual.
async function iniciar(ctx, fecha) {
  fecha = fecha || hoy();
  const id = docId(fecha);
  let doc = store.findById(ENTIDAD, id);
  if (!doc) {
    const ahora = new Date().toISOString();
    doc = {
      id, fecha, estado: "pendiente",
      iniciado_por: { key: ctx.user.key, nombre: ctx.user.nombre },
      iniciado_en: ahora,
      completadas: {},
      incidencias: "",
      completado_por: null, completado_en: null, duracion_ms: null,
      notif: null,
      actualizado_en: ahora,
    };
    store.insert(ENTIDAD, doc);
    await flushSeguro(fecha);
  }
  return decorar(store.findById(ENTIDAD, id), Object.assign({}, ctx, { fecha }));
}

// Confirma la tarea n (debe ser EXACTAMENTE la siguiente). Opcionalmente adjunta/
// actualiza el texto de incidencias en la misma confirmación.
async function completar(ctx, n, incidencia) {
  const fecha = hoy();
  const id = docId(fecha);

  // ── Sección crítica SÍNCRONA (sin await): lee, valida orden, escribe ───────
  const doc = store.findById(ENTIDAD, id);
  if (!doc) { const e = new Error("Primero inicia el cierre de hoy."); e.status = 409; e.estado = estado(ctx, fecha); throw e; }
  if (doc.estado === "completado") { const e = new Error("El cierre de hoy ya está completado."); e.status = 409; e.estado = decorar(doc, Object.assign({}, ctx, { fecha })); throw e; }

  const nn = Number(n);
  if (!Number.isInteger(nn) || nn < 1 || nn > TOTAL) { const e = new Error("Tarea no válida."); e.status = 400; throw e; }

  const hechas = nHechas(doc);
  const esperada = hechas + 1;
  if (nn !== esperada) {
    const e = new Error("Debes completar las tareas en orden. La tarea que toca ahora es la " + esperada + ".");
    e.status = 409; e.esperada = esperada; e.recibida = nn; e.estado = decorar(doc, Object.assign({}, ctx, { fecha }));
    throw e;
  }

  const ahora = new Date().toISOString();
  const completadas = Object.assign({}, doc.completadas || {});
  completadas[nn] = { usuario_key: ctx.user.key, usuario_nombre: ctx.user.nombre, en: ahora };
  const patch = { completadas, actualizado_en: ahora };
  if (incidencia != null && String(incidencia).trim() !== "") {
    patch.incidencias = String(incidencia).slice(0, 2000);
    patch.incidencias_por = { key: ctx.user.key, nombre: ctx.user.nombre, en: ahora };
  }
  let justCompletado = false;
  if (nn === TOTAL) {
    justCompletado = true;
    patch.estado = "completado";
    patch.completado_por = { key: ctx.user.key, nombre: ctx.user.nombre };
    patch.completado_en = ahora;
    patch.duracion_ms = new Date(ahora).getTime() - new Date(doc.iniciado_en || ahora).getTime();
    patch.notif = { estado: "pendiente", intentos: 0 };
  }
  store.update(ENTIDAD, id, patch);
  // ── Fin de la sección crítica síncrona ─────────────────────────────────────

  await flushSeguro(fecha);

  // Al terminar las 48: dispara el aviso a Jon (reintento idempotente) y espera el
  // primer intento para devolver el ESTADO REAL del envío (nunca un falso "enviada").
  if (justCompletado) {
    try { await notify.notificar(id); } catch (e) { /* el reintento persistido se encarga */ }
  }

  return decorar(store.findById(ENTIDAD, id), Object.assign({}, ctx, { fecha }));
}

// Guarda/actualiza el texto de incidencias sin tocar el avance de tareas.
async function guardarIncidencia(ctx, texto) {
  const fecha = hoy();
  const id = docId(fecha);
  const doc = store.findById(ENTIDAD, id);
  if (!doc) { const e = new Error("Primero inicia el cierre de hoy."); e.status = 409; throw e; }
  const ahora = new Date().toISOString();
  store.update(ENTIDAD, id, {
    incidencias: String(texto || "").slice(0, 2000),
    incidencias_por: { key: ctx.user.key, nombre: ctx.user.nombre, en: ahora },
    actualizado_en: ahora,
  });
  await flushSeguro(fecha);
  return decorar(store.findById(ENTIDAD, id), Object.assign({}, ctx, { fecha }));
}

// Flush que, si la persistencia falla, RECONCILIA la caché al estado durable (para
// no "avanzar" en memoria si no se guardó) y relanza el error (→ 500 en la ruta).
async function flushSeguro() {
  try {
    await store.flush();
  } catch (e) {
    try { await store.reconciliar(ENTIDAD); } catch (_) {}
    const err = new Error("No se pudo guardar el cierre; inténtalo de nuevo (no se ha avanzado).");
    err.status = 500;
    throw err;
  }
}

// ── Vistas de administración (Jon) ───────────────────────────────────────────
// Lista de cierres con filtros (fecha, responsable, estado), más reciente primero.
function historial(filtros) {
  filtros = filtros || {};
  let docs = (store.readAll(ENTIDAD) || []).slice();
  if (filtros.estado) docs = docs.filter((d) => d.estado === filtros.estado);
  if (filtros.fecha) docs = docs.filter((d) => d.fecha === filtros.fecha);
  if (filtros.responsable) {
    const q = String(filtros.responsable).toLowerCase();
    docs = docs.filter((d) => {
      const ini = d.iniciado_por && d.iniciado_por.nombre ? d.iniciado_por.nombre.toLowerCase() : "";
      const fin = d.completado_por && d.completado_por.nombre ? d.completado_por.nombre.toLowerCase() : "";
      return ini.includes(q) || fin.includes(q);
    });
  }
  docs.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  return docs.map((d) => ({
    id: d.id, fecha: d.fecha, estado: d.estado,
    iniciado_por: d.iniciado_por || null,
    iniciado_en: h(d.iniciado_en),
    completado_por: d.completado_por || null,
    completado_en: h(d.completado_en),
    duracion_texto: d.estado === "completado" ? tz.duracion(d.duracion_ms) : null,
    completadas_n: nHechas(d),
    total: TOTAL,
    tiene_incidencias: !!(d.incidencias && d.incidencias.trim()),
    notif: d.notif || null,
  }));
}

// Detalle completo de un cierre (todas las tareas con su usuario y hora).
function detalle(id) {
  const doc = store.findById(ENTIDAD, id);
  if (!doc) return null;
  const base = decorar(doc, { esAdmin: true, fecha: doc.fecha });
  // Lista plana de las 48 con quién y cuándo (para la vista de Jon).
  base.tareas_detalle = tareas.TAREAS.map((t) => {
    const c = doc.completadas ? doc.completadas[t.n] : null;
    return {
      n: t.n, bloque: t.bloque, texto: t.texto,
      hecha: !!c,
      usuario_nombre: c ? c.usuario_nombre : null,
      usuario_key: c ? c.usuario_key : null,
      completada_en: c ? h(c.en) : null,
    };
  });
  base.incidencias_detalle = doc.incidencias || "";
  base.notif = doc.notif ? decorarNotif(doc.notif) : null;
  return base;
}

module.exports = {
  ENTIDAD, TOTAL, hoy, docId,
  estado, iniciar, completar, guardarIncidencia,
  historial, detalle, decorar,
};
