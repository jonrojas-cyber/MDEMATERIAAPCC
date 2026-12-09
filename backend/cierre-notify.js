// AVISO DE CIERRE COMPLETADO → JON, con entrega FIABLE (reintento) e IDEMPOTENTE.
//
// Al confirmarse la última tarea del cierre diario, se avisa a Jon por Web Push
// (funciona con la app cerrada). A diferencia de sv-timers (at-most-once: borra el
// trabajo antes de enviar), aquí la entrega es AT-LEAST-ONCE con efecto idempotente:
//   · El trabajo se persiste en config (doc "cierre_notif_jobs") y se reprograma al
//     reiniciar el servidor (init), así un fallo o un reinicio NO pierde el aviso.
//   · Antes de cada intento se re-lee el cierre: si su notif.estado ya es "enviada"
//     NO se reenvía (idempotencia), y el push lleva `topic` para que el servicio de
//     push colapse duplicados en cola.
//   · Solo se marca "enviada" con confirmación REAL del sistema (enviados > 0).
//
// Destinatario: la cuenta admin de Jon (usuario REAL, no inventado). Se resuelve por
// config (cierre_aviso_destinatario_key) → usuario cuyo key/nombre es Jon → 1er admin.

const store = require("./data-store");
const push = require("./push");
const tz = require("./tz");

const JOBS_ID = "cierre_notif_jobs";          // doc en 'config' con la cola persistida
const ENTIDAD = "cierres_diarios";
const MAX_INTENTOS = 8;
// Backoff (segundos) por nº de intento ya hecho. Tras agotarlos, el trabajo se
// retira y el estado queda "fallida"/"sin_destino" (visible, nunca falso "enviada").
const BACKOFF = [30, 120, 300, 900, 1800, 3600, 3600, 3600];
const TTL_PUSH = 24 * 3600;                   // el aviso vive 24 h en el servicio de push

const timers = new Map();                     // cierre_id -> Timeout (en memoria)

function leerJobs() {
  const c = store.findById("config", JOBS_ID);
  return c && Array.isArray(c.valor) ? c.valor : [];
}
function guardarJobs(lista) {
  const e = store.findById("config", JOBS_ID);
  if (e) store.update("config", JOBS_ID, { valor: lista });
  else store.insert("config", { id: JOBS_ID, valor: lista });
}
function quitarJob(cierreId) {
  guardarJobs(leerJobs().filter((j) => j.cierre_id !== cierreId));
  const t = timers.get(cierreId);
  if (t) { clearTimeout(t); timers.delete(cierreId); }
}
function ponerJob(job) {
  const otros = leerJobs().filter((j) => j.cierre_id !== job.cierre_id);
  guardarJobs(otros.concat(job));
}

// ── Destinatario: la cuenta real de Jon (admin). Nunca se inventa. ───────────
function norm(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
}
function esJon(u) {
  const k = norm(u.key), id = norm(u.id), n = norm(u.nombre);
  return k === "jon" || id === "jon" || n === "jon" || n.startsWith("jonatan") || k.startsWith("jon");
}
function destinatario() {
  const usuarios = store.readAll("usuarios") || [];
  // 1) Override explícito por configuración.
  const cfg = store.findById("config", "cierre_aviso_destinatario_key");
  if (cfg && cfg.valor) {
    const u = usuarios.find((x) => x.key === cfg.valor || x.id === cfg.valor);
    if (u) return { key: u.key, nombre: u.nombre };
  }
  // 2) El usuario Jon (tolerante al nombre).
  const jon = usuarios.find(esJon);
  if (jon) return { key: jon.key, nombre: jon.nombre };
  // 3) Último recurso: el primer admin. Si no hay usuarios cargados aún (store dev
  //    vacío hasta el primer login), se asume la cuenta base "Jon".
  const admin = usuarios.find((u) => u.rol === "admin");
  if (admin) return { key: admin.key, nombre: admin.nombre };
  return { key: "Jon", nombre: "Jon" };
}

// Texto del aviso según el contenido exacto pedido por la fundadora.
function payloadDe(doc, dest) {
  const total = Object.keys(doc.completadas || {}).length;
  const fh = tz.fechaHora(doc.completado_en);
  const dur = tz.duracion(doc.duracion_ms);
  const inc = (doc.incidencias || "").trim();
  const incTxt = inc ? `Incidencias: ${inc}` : "Incidencias: sin incidencias";
  const quien = (doc.completado_por && doc.completado_por.nombre) || (doc.iniciado_por && doc.iniciado_por.nombre) || "equipo";
  return {
    title: "Cierre de M de Materia completado",
    body: `Finalizado por: ${quien}. ${fh}. Tareas: ${total}/48. Duración: ${dur}. ${incTxt}`,
    url: "/?cierre=" + encodeURIComponent(doc.id),
    tag: "cierre-" + doc.id,
    kind: "cierre",
  };
}

function setNotif(doc, patch) {
  const notif = Object.assign({}, doc.notif || {}, patch);
  store.update(ENTIDAD, doc.id, { notif });
  return notif;
}

// Un intento de envío. Devuelve el estado de notif resultante (objeto).
async function intentar(cierreId) {
  timers.delete(cierreId);
  const doc = store.findById(ENTIDAD, cierreId);
  if (!doc || doc.estado !== "completado") { quitarJob(cierreId); return null; }
  if (doc.notif && doc.notif.estado === "enviada") { quitarJob(cierreId); return doc.notif; } // idempotente

  const job = leerJobs().find((j) => j.cierre_id === cierreId) || { cierre_id: cierreId, intentos: 0 };
  const dest = destinatario();
  const intentos = (job.intentos || 0) + 1;

  let r;
  try {
    r = await push.enviarAUsuario(dest.key, payloadDe(doc, dest), { urgency: "high", ttl: TTL_PUSH, topic: cierreId });
  } catch (e) {
    r = { enviados: 0, total: 0, sin_dispositivos: true, ultimo_error: e.message };
  }

  let notif;
  if (r.enviados > 0) {
    // Confirmación real del servicio de push: aceptó el mensaje para ≥1 dispositivo.
    notif = setNotif(doc, {
      estado: "enviada", destinatario_key: dest.key, destinatario_nombre: dest.nombre,
      enviada_en: new Date().toISOString(), push_enviados: r.enviados, intentos, ultimo_error: null,
    });
    quitarJob(cierreId);
  } else {
    // Sin dispositivos del destinatario → "sin_destino"; con dispositivos pero todos
    // fallaron → "fallida". En ambos casos reintentamos (con backoff) por si Jon activa
    // los avisos o el fallo era transitorio, hasta agotar MAX_INTENTOS.
    const estado = r.sin_dispositivos ? "sin_destino" : "fallida";
    notif = setNotif(doc, {
      estado, destinatario_key: dest.key, destinatario_nombre: dest.nombre,
      intentos, ultimo_error: r.ultimo_error || (r.sin_dispositivos ? "el destinatario no tiene ningún dispositivo con avisos activados" : "fallo de envío"),
      push_enviados: 0,
    });
    if (intentos < MAX_INTENTOS) {
      agendar({ cierre_id: cierreId, intentos }, BACKOFF[Math.min(intentos - 1, BACKOFF.length - 1)]);
    } else {
      quitarJob(cierreId); // agotado: queda en estado visible, no se pierde el cierre
    }
  }
  try { await store.flush(); } catch (e) {}
  return notif;
}

function agendar(job, segundos) {
  ponerJob({ cierre_id: job.cierre_id, intentos: job.intentos || 0, next_at: Date.now() + segundos * 1000 });
  const t = setTimeout(() => { intentar(job.cierre_id).catch(() => {}); }, Math.min(segundos * 1000, 2147483000));
  if (t.unref) t.unref();
  timers.set(job.cierre_id, t);
}

// Llamado por el motor al completar el cierre: encola y HACE el primer intento ya
// (para devolver el estado real en la respuesta). Idempotente: si ya se envió, no
// reenvía. Devuelve el estado notif resultante del primer intento.
async function notificar(cierreId) {
  ponerJob({ cierre_id: cierreId, intentos: 0, next_at: Date.now() });
  try { await store.flush(); } catch (e) {}
  return intentar(cierreId);
}

// Al arrancar el servidor: reprograma los avisos pendientes (no entregados). Así un
// reinicio no pierde el aviso. Idempotente: intentar() re-comprueba notif.estado.
function init() {
  const jobs = leerJobs();
  const now = Date.now();
  jobs.forEach((j) => {
    const espera = Math.max(0, (j.next_at || now) - now);
    const t = setTimeout(() => { intentar(j.cierre_id).catch(() => {}); }, Math.min(espera, 2147483000));
    if (t.unref) t.unref();
    timers.set(j.cierre_id, t);
  });
  return jobs.length;
}

module.exports = { notificar, intentar, init, destinatario, payloadDe, leerJobs };
