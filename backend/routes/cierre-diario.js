const express = require("express");
const cierre = require("../cierre-diario");
const { soloAdmin } = require("./_guard");

const router = express.Router();

// Contexto del usuario autenticado (nunca un nombre a mano): identidad + inicio de
// sesión (de req.user.iat, hora del servidor) + si es admin.
function ctxDe(req) {
  return {
    user: { key: req.user.key, nombre: req.user.nombre },
    iat: req.user.iat,
    esAdmin: req.user.rol === "admin",
  };
}

// Convierte los errores del motor (con .status y .estado) en respuesta HTTP.
function fallo(res, e) {
  const status = e.status || 500;
  const body = { error: e.message };
  if (e.estado) body.estado = e.estado;         // el cliente re-sincroniza su UI
  if (e.esperada) body.esperada = e.esperada;
  return res.status(status).json(body);
}

// Estado del cierre de hoy (para pintar la pantalla y recuperar el progreso).
router.get("/", (req, res) => {
  try { res.json(cierre.estado(ctxDe(req))); }
  catch (e) { fallo(res, e); }
});

// Inicia el cierre de hoy (registra responsable + hora de servidor). Idempotente.
router.post("/iniciar", async (req, res) => {
  try { res.json(await cierre.iniciar(ctxDe(req))); }
  catch (e) { fallo(res, e); }
});

// Confirma la tarea n (debe ser la siguiente en orden). Devuelve el estado nuevo.
router.post("/tarea", async (req, res) => {
  const { n, incidencia } = req.body || {};
  try { res.json(await cierre.completar(ctxDe(req), n, incidencia)); }
  catch (e) { fallo(res, e); }
});

// Guarda/actualiza las incidencias (opcional, no salta tareas).
router.post("/incidencia", async (req, res) => {
  const { texto } = req.body || {};
  try { res.json(await cierre.guardarIncidencia(ctxDe(req), texto)); }
  catch (e) { fallo(res, e); }
});

// ── Administración (solo Jon / admin): historial y detalle ───────────────────
router.get("/historial", (req, res) => {
  if (!soloAdmin(req, res)) return;
  try {
    res.json(cierre.historial({
      estado: req.query.estado || "",
      fecha: req.query.fecha || "",
      responsable: req.query.responsable || "",
    }));
  } catch (e) { fallo(res, e); }
});

router.get("/detalle/:id", (req, res) => {
  if (!soloAdmin(req, res)) return;
  try {
    const d = cierre.detalle(req.params.id);
    if (!d) return res.status(404).json({ error: "No existe ese cierre." });
    res.json(d);
  } catch (e) { fallo(res, e); }
});

module.exports = router;
