// Notificaciones push al dispositivo (Web Push). Funcionan aunque la app esté
// cerrada y el navegador en segundo plano: el Service Worker recibe el push y
// muestra la notificación del sistema.
//
// Claves VAPID: se toman de VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY si están; si no,
// se generan y se guardan en la entidad "config" (doc id "vapid"). En modo
// efímero (sin Postgres) esas claves y las suscripciones se pierden al reiniciar
// el servidor, por lo que habría que volver a "Activar avisos en este
// dispositivo". Con Postgres o con las claves en variables de entorno, persiste.

const webpush = require("web-push");
const store = require("./data-store");

const SUBJECT = process.env.VAPID_SUBJECT || "mailto:avisos@mdemateria.app";
let keys = null;

function loadKeys() {
  if (keys) return keys;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    keys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  } else {
    const docs = store.readAll("config");
    let doc = docs.find((d) => d.id === "vapid");
    if (!doc || !doc.publicKey || !doc.privateKey) {
      const g = webpush.generateVAPIDKeys();
      doc = { id: "vapid", publicKey: g.publicKey, privateKey: g.privateKey };
      const idx = docs.findIndex((d) => d.id === "vapid");
      if (idx === -1) docs.push(doc);
      else docs[idx] = doc;
      store.writeAll("config", docs);
      console.warn(
        "Push: generadas claves VAPID nuevas. En modo efímero cambian al reiniciar " +
          "(define VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY o conecta Postgres para fijarlas)."
      );
    }
    keys = { publicKey: doc.publicKey, privateKey: doc.privateKey };
  }
  webpush.setVapidDetails(SUBJECT, keys.publicKey, keys.privateKey);
  return keys;
}

function getPublicKey() {
  return loadKeys().publicKey;
}

function listSubs() {
  return store.readAll("push_subs");
}

// Guarda (o actualiza) una suscripción del navegador. Si se pasa `usuarioKey`
// (p. ej. req.user.key), la suscripción queda ASOCIADA a ese usuario para poder
// dirigirle avisos concretos (enviarAUsuario); si no, queda sin dueño (solo la
// alcanza enviarATodos). No se pierde el dueño previo al re-suscribir el mismo
// dispositivo si esta vez no viene (se conserva el que tuviera).
function guardarSub(sub, usuarioKey) {
  if (!sub || !sub.endpoint || !sub.keys) throw new Error("Suscripción inválida");
  const subs = store.readAll("push_subs");
  const idx = subs.findIndex((s) => s.endpoint === sub.endpoint);
  const rec = { id: sub.endpoint, endpoint: sub.endpoint, keys: sub.keys, creado_en: new Date().toISOString() };
  if (usuarioKey) rec.usuario_key = String(usuarioKey);
  if (idx === -1) subs.push(rec);
  else subs[idx] = { ...subs[idx], ...rec, usuario_key: usuarioKey ? String(usuarioKey) : subs[idx].usuario_key };
  store.writeAll("push_subs", subs);
  return { dispositivos: subs.length };
}

function borrarSub(endpoint) {
  const subs = store.readAll("push_subs").filter((s) => s.endpoint !== endpoint);
  store.writeAll("push_subs", subs);
  return { dispositivos: subs.length };
}

// Envía una notificación a todos los dispositivos suscritos. Limpia los muertos.
// `opciones`: { ttl (segundos de vida del push), urgency ("very-low"|"low"|
// "normal"|"high"), topic (colapsa avisos del mismo tema) }. Por defecto el push
// vive 4 semanas: para un "retira" eso haría que un aviso llegara caduco días
// después (pwa.2); por eso sv-timers pasa un TTL corto y urgencia alta.
async function _enviarLista(subs, payload, opciones = {}) {
  loadKeys();
  if (!subs.length) return { enviados: 0, fallidos: 0, total: 0, eliminados: 0, ultimo_error: null };
  const data = JSON.stringify(payload);
  const opts = {};
  if (opciones.ttl != null) opts.TTL = Number(opciones.ttl);
  if (opciones.urgency) opts.urgency = opciones.urgency;
  if (opciones.topic) opts.topic = String(opciones.topic).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32);
  let enviados = 0;
  let fallidos = 0;
  let ultimo_error = null;
  const muertos = [];
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, data, opts);
        enviados++;
      } catch (e) {
        fallidos++;
        ultimo_error = (e && e.statusCode ? `HTTP ${e.statusCode}` : (e && e.message)) || "error";
        if (e.statusCode === 404 || e.statusCode === 410) muertos.push(s.endpoint);
      }
    })
  );
  if (muertos.length) {
    store.writeAll(
      "push_subs",
      store.readAll("push_subs").filter((s) => !muertos.includes(s.endpoint))
    );
  }
  return { enviados, fallidos, total: subs.length, eliminados: muertos.length, ultimo_error };
}

// Envía una notificación a TODOS los dispositivos suscritos. Limpia los muertos.
async function enviarATodos(payload, opciones = {}) {
  return _enviarLista(store.readAll("push_subs"), payload, opciones);
}

// Envía SOLO a los dispositivos asociados a un usuario concreto (por usuario_key).
// Devuelve además `sin_dispositivos: true` cuando ese usuario no tiene ninguna
// suscripción asociada (no se puede avisarle con la app cerrada todavía).
async function enviarAUsuario(usuarioKey, payload, opciones = {}) {
  const k = String(usuarioKey || "");
  const subs = store.readAll("push_subs").filter((s) => s.usuario_key === k);
  const r = await _enviarLista(subs, payload, opciones);
  return { ...r, sin_dispositivos: subs.length === 0 };
}

// ¿Tiene este usuario algún dispositivo suscrito para avisos?
function usuarioTieneDispositivos(usuarioKey) {
  const k = String(usuarioKey || "");
  return store.readAll("push_subs").some((s) => s.usuario_key === k);
}

function disponible() {
  return listSubs().length > 0;
}

module.exports = { getPublicKey, guardarSub, borrarSub, enviarATodos, enviarAUsuario, usuarioTieneDispositivos, disponible, listSubs };
