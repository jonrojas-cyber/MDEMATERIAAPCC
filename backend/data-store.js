// Almacén de datos de Control M · Producción.
//
// API pública (síncrona) idéntica a la original — las rutas no cambian:
//   readAll, writeAll, findById, update, insert, nextId, DATA_DIR
//
// Por debajo mantiene una caché en memoria que se hidrata al arrancar:
//   · Con DATABASE_URL  → lee/escribe en PostgreSQL (persistente entre despliegues).
//   · Sin DATABASE_URL  → lee/escribe en los ficheros JSON de /data (como siempre).
//
// La primera vez que arranca contra una base vacía, siembra cada tabla con el
// contenido de su JSON inicial (seed).

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const db = require("./db");

// SEED_DIR: semillas versionadas (fuente de verdad para sembrar). En modo
// aislado NUNCA se escribe aquí, así los fixtures del repo no se mutan.
const SEED_DIR = path.join(__dirname, "data");
// DATA_DIR: almacén runtime escribible. En producción coincide con SEED_DIR
// (comportamiento idéntico de siempre). Los tests y cualquier entorno aislado
// definen CONTROL_M_DATA_DIR para NO tocar los ficheros versionados ni los
// datos reales. Así la suite deja de depender de `git checkout` para limpiar.
const DATA_DIR = resolveDataDir();

function resolveDataDir() {
  const env = (process.env.CONTROL_M_DATA_DIR || "").trim();
  if (!env) return SEED_DIR;
  const dir = path.resolve(env);
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
  return dir;
}

// Todas las entidades del sistema (incluye las nuevas: productos, ventas, impresiones).
const ENTITIES = [
  "materias",
  "recetas",
  "lotes",
  "preparaciones",
  "revisiones",
  "ajustes",
  "proveedores",
  "recepciones",
  "etiquetas",
  "productos",
  "ventas",
  "impresiones",
  "consumos",
  "sincronizaciones",
  "justificantes",
  "pedidos",
  "config",
  "push_subs",
  "compras_productos",
  "precios_historico",
  "usuarios", // cuentas con PIN hasheado (seguridad)
  "auditoria", // registro de acciones críticas (trazabilidad)
  "docs_agora", // documentos de Ágora (estado: procesado/bloqueado) — idempotencia
  "stock_movements", // libro de movimientos de stock (el stock no cambia sin movimiento)
  "recetario_cafe", // recetas de calibración por tipo de café (dosis, molienda, tiempo)
  "apertura", // checklist de apertura del local, por día (rutina de arranque)
  "inventarios", // recuentos físicos vs teórico (descuadre de almacén)
  // ── Centro de Control (capa financiera / negocio, solo admin) ──────────────
  "fixed_costs", // costes fijos (alquiler, luz, gestoría…) con periodicidad y prorrateo
  "variable_costs", // gastos variables puntuales no ligados a una recepción
  "debts", // deudas (préstamos, leasing, renting, tarjetas, deuda fiscal…)
  "assets", // activos (cafetera, neveras, TPV, mobiliario…) y su valor
  "financial_accounts", // cuentas de dinero (caja, banco) — liquidez
  "treasury_movements", // movimientos de tesorería (cobros/pagos previstos o hechos)
  "business_targets", // objetivos configurables (ventas, food cost, coste laboral…)
  "staff_finance", // datos económicos del equipo (coste/hora, jornada, estado)
  "financial_snapshots", // fotos financieras periódicas (base para la "máquina del tiempo")
  "executive_notes", // notas del propietario en el Centro de Control
  "business_health_config", // pesos configurables de la Salud del Negocio (no hardcodeados)
  "business_config", // perfil operativo (horario de apertura, ticket medio, inflación) — singleton
  "cierres_mes", // cierres mensuales congelados (informe macro+micro por mes)
  // ── MBDS · Materia Beverage Design System (laboratorio de I+D de bebidas) ──
  "mbds_ingredientes", // biblioteca sensorial: cada ingrediente y su función
  "mbds_cordiales",    // cordiales (base sensorial) con proceso y parámetros
  "mbds_bebidas",      // bebidas finales (alcohólica / 0.0) con validación Materia
  "mbds_catas",        // catas: puntuación sensorial por bebida
  "mbds_lotes",        // control de producción por lote
  // ── Cierre de caja (arqueo diario · conciliación Ágora/efectivo/tarjetas) ──
  "cierres_caja",      // cierres de caja por día/local/turno (estados + versiones, nunca se borran)
  // ── Lotes de producción (Burbujas/Spritz): litros producidos + hora exacta ──
  "lotes_produccion",  // registro de cada prebache: producto, litros, timestamp exacto
  // ── Turnos del equipo: cuadrante semanal (persona · día · horario · función) ──
  "turnos",            // turnos recurrentes por persona y día de la semana, con su función
  // ── Fichaje: reloj de entrada/salida/pausa del equipo (eventos) ──────────────
  "fichajes",          // eventos de fichaje: persona · fecha · tipo (entrada/pausa/salida) · ts
  // ── Sistema de Equipo (estilo operaciones): ausencias, tablón, incidencias ───
  "ausencias",         // vacaciones/bajas/permisos: solicitud + aprobación
  "tablon",            // comunicación interna: avisos/publicaciones para el equipo
  "incidencias",       // partes del equipo: avería/stock/limpieza… con estado
  // ── Análisis del mes: snapshot mensual de ventas (mix, día de semana, serie) ──
  "analisis_mes",      // un registro por mes (id am-YYYY-MM) con los agregados de Ágora
  // ── Catálogo de etiquetas de producción: productos/preparaciones con vida útil ──
  "etiquetas_catalogo",// {id, nombre, vida_dias, categoria} para el buscador de etiquetas
  // ── Fichas APPCC por producto: datos de manipulación/vida útil que PERSISTEN
  //    aunque Ágora cambie nombre/precio/familia (keyed por ref estable) ──
  "appcc_fichas",      // {id: ref, vida_util_dias, conservacion, notas, alergenos, actualizado_en/por}
  // ── Informes de sincronización de productos desde Ágora ──
  "appcc_sync",        // {id, fecha, usuario, nuevos/actualizados/desactivados/..., resumen}
  // ── Lotes internos (trazabilidad APPCC): cada manipulación de un producto ──
  //    genera un lote con id único e inmutable, operación, fechas, responsable,
  //    fecha límite interna, historial de impresiones, estado y lotes de origen.
  "lotes_internos",    // {id, ref, producto, agora_id, operacion, proveedor, lote_original, caducidad_original, fecha_manipulacion, usuario, num_etiquetas, fecha_limite_interna, conservacion, alergenos, lotes_origen, estado, historial, ...}
  // ── Clientes · CRM + fidelización (puntos, datos del cliente, consentimiento RGPD) ──
  "clientes",           // {id, codigo, nombre, telefono, email, cumpleanos, nacionalidad, idioma, gustos[], notas, puntos, total_gastado, visitas, consentimiento:{datos,marketing,fecha}, activo, creado_en}
  "puntos_movimientos", // {id, cliente_id, tipo (acredita/canjea/ajuste), puntos, importe, motivo, ts, usuario}
  // ── Cierre diario · checklist secuencial de cierre del local (48 tareas) ──
  "cierres_diarios",    // {id:cie-YYYY-MM-DD, fecha, estado, iniciado_por, iniciado_en, completadas{n:{usuario_key,usuario_nombre,en}}, completado_por/_en, duracion_ms, incidencias, notif}
];

const cache = {};
let usingDb = false;
let dbConnectFailed = false; // DATABASE_URL presente pero la conexión falló

function filePath(name) {
  return path.join(DATA_DIR, `${name}.json`);
}

function seedPath(name) {
  return path.join(SEED_DIR, `${name}.json`);
}

// Lee la semilla versionada de una entidad (solo lectura, desde SEED_DIR).
function readSeed(name) {
  try {
    return JSON.parse(fs.readFileSync(seedPath(name), "utf-8"));
  } catch (e) {
    return [];
  }
}

function readFile(name) {
  let crudo;
  try {
    crudo = fs.readFileSync(filePath(name), "utf-8");
  } catch (e) {
    if (e.code !== "ENOENT") throw e; // error de E/S real: no lo escondas
    // Fichero runtime ausente en modo aislado (CONTROL_M_DATA_DIR): siembra
    // transparente desde las semillas versionadas. Los tests ven los fixtures
    // de siempre, pero cualquier escritura cae en la copia temporal, nunca en
    // SEED_DIR. En producción (DATA_DIR === SEED_DIR) esto no aplica.
    if (DATA_DIR !== SEED_DIR) {
      const seed = readSeed(name);
      try { writeFile(name, seed); } catch (_) {}
      return seed;
    }
    return []; // producción: entidad nueva aún sin fichero → colección vacía
  }
  try {
    return JSON.parse(crudo);
  } catch (e) {
    // JSON corrupto: NO devolver [] en silencio (datos.4). Si lo hiciéramos, la
    // siguiente escritura sobrescribiría el fichero y perdería la entidad entera.
    // Mejor fallar de forma visible para restaurar desde copia (scripts/restore.js).
    const err = new Error(
      `Fichero de datos corrupto '${name}.json' (${e.message}). ` +
      `Restaura desde copia con scripts/restore.js antes de continuar; no se sobrescribe.`
    );
    err.code = "DATOS_CORRUPTOS";
    throw err;
  }
}

function writeFile(name, data) {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) {}
  // Escritura ATÓMICA: escribe en un temporal y renombra (rename es atómico en
  // el mismo sistema de ficheros). Evita el fichero a medias si el proceso cae
  // a mitad de la escritura (datos.4). El temporal lleva pid+aleatorio para no
  // chocar entre escrituras concurrentes del mismo fichero.
  const final = filePath(name);
  const tmp = `${final}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf-8");
  fs.renameSync(tmp, final);
}

// Se llama una vez al arrancar el servidor, antes de aceptar peticiones.
async function init() {
  // BLINDAJE DE TESTS: en modo AISLADO (CONTROL_M_DATA_DIR definido) NUNCA se
  // conecta a la DATABASE_URL del entorno, aunque esté definida — así una prueba
  // no puede escribir en la base REAL (un DATA_DIR temporal no protege Postgres).
  // Para probar contra una BD de test de verdad, usa CONTROL_M_ALLOW_DB=1 con una
  // DATABASE_URL de test; nunca la de producción.
  const aislado = DATA_DIR !== SEED_DIR;
  const permitirDb = !aislado || process.env.CONTROL_M_ALLOW_DB === "1";
  if (process.env.DATABASE_URL && permitirDb) {
    usingDb = await db.connect().catch((e) => {
      dbConnectFailed = true;
      console.error("No se pudo conectar a PostgreSQL:", e.message);
      return false;
    });
  } else {
    if (process.env.DATABASE_URL && aislado) {
      console.warn("data-store: modo aislado (test) → se IGNORA DATABASE_URL para no tocar la base real.");
    }
    usingDb = false;
  }

  for (const name of ENTITIES) {
    if (usingDb) {
      await db.ensureTable(name);
      let rows = await db.loadAll(name);
      if (rows.length === 0) {
        const seed = readSeed(name); // siembra inicial desde las semillas versionadas
        if (seed.length) {
          await db.replaceAll(name, seed);
          rows = seed;
        }
      }
      cache[name] = rows;
    } else {
      cache[name] = readFile(name);
    }
  }

  console.log(
    usingDb
      ? "data-store: PostgreSQL activo (datos persistentes)"
      : "data-store: modo ficheros JSON (sin DATABASE_URL)"
  );
}

// ── Cola de escritura por entidad ───────────────────────────────────────────
// Serializa las escrituras de cada entidad (orden garantizado) y permite
// esperar la confirmación con flush(). En modo JSON la escritura es síncrona y
// durable (fs.writeFileSync), así que la promesa resuelve ya confirmada.
const colas = {};
let ultimoErrorEscritura = null; // último fallo de escritura desde el último flush
// Entidades cuya CACHÉ quedó por delante del almacén durable (una escritura
// modificó la caché pero el guardado falló). Reads sobre ellas podrían "mentir"
// hasta que se reconcilie. Se limpia al confirmarse una escritura o al reconciliar.
const divergentes = new Set();
function encolar(name, op) {
  const prev = colas[name] || Promise.resolve();
  // La cadena NO se envenena (cada op captura su error para no bloquear futuras
  // escrituras), pero el fallo se REGISTRA para que flush() lo propague. Así una
  // escritura fallida en Postgres no se reporta como éxito (datos.3 / tests.1).
  const next = prev.then(op).then(
    () => { divergentes.delete(name); }, // confirmada: caché y BD coinciden
    (e) => {
      ultimoErrorEscritura = e instanceof Error ? e : new Error(String(e));
      divergentes.add(name); // la caché quedó por delante de la BD: divergencia (persistencia)
      console.error(`Error guardando '${name}':`, e && e.message);
    }
  );
  colas[name] = next;
  return next;
}

// Escritura JSON síncrona y DURABLE (writeFileSync + rename atómico). Si falla, la
// caché quedó por delante del fichero (que sigue intacto por el rename atómico):
// se marca divergencia y se relanza para que NADIE lo tome por éxito.
function escribirJSON(name) {
  try { writeFile(name, cache[name]); divergentes.delete(name); }
  catch (e) { divergentes.add(name); throw e; }
}
// Espera a que TODAS las escrituras pendientes terminen y LANZA si alguna falló.
// Las rutas que hacen `await store.flush()` antes de responder obtienen así un
// error (→ 500) en vez de un falso 200 cuando la persistencia falla.
async function flush() {
  await Promise.allSettled(Object.values(colas));
  if (ultimoErrorEscritura) {
    const e = ultimoErrorEscritura;
    ultimoErrorEscritura = null;
    throw e;
  }
}

// Persistencia por fila (no reescribe la tabla entera).
function persistUpsert(name, row) {
  if (usingDb) return encolar(name, () => db.upsert(name, row));
  escribirJSON(name); // JSON: durable y síncrono (lanza si falla)
  return Promise.resolve();
}
function persistDelete(name, id) {
  if (usingDb) return encolar(name, () => db.del(name, id));
  escribirJSON(name);
  return Promise.resolve();
}
// Reemplazo masivo (writeAll): solo cuando de verdad cambia toda la colección.
function persistAll(name) {
  if (usingDb) return encolar(name, () => db.replaceAll(name, cache[name]));
  escribirJSON(name);
  return Promise.resolve();
}

function readAll(name) {
  if (!cache[name]) cache[name] = readFile(name); // fallback defensivo
  return cache[name];
}

function writeAll(name, data) {
  cache[name] = data;
  persistAll(name);
  return data;
}

function findById(name, id) {
  return readAll(name).find((item) => item.id === id) || null;
}

function update(name, id, patch) {
  const items = readAll(name);
  const idx = items.findIndex((item) => item.id === id);
  if (idx === -1) return null;
  items[idx] = { ...items[idx], ...patch };
  persistUpsert(name, items[idx]); // CRUD real: una sola fila
  return items[idx];
}

function insert(name, item) {
  const items = readAll(name);
  items.push(item);
  persistUpsert(name, item); // CRUD real: una sola fila
  return item;
}

// Inserción incremental por LOTE: añade N filas nuevas sin reescribir toda la
// tabla (datos.5/rendimiento.1). En JSON = una sola escritura de fichero; en
// PostgreSQL = una transacción de upserts (NO borra el histórico, a diferencia de
// writeAll→replaceAll). Devuelve las filas insertadas.
function insertMany(name, rows) {
  const lista = Array.isArray(rows) ? rows.filter((r) => r && r.id != null) : [];
  if (!lista.length) return lista;
  const items = readAll(name);
  for (const r of lista) items.push(r);
  if (usingDb) encolar(name, () => db.insertMany(name, lista));
  else escribirJSON(name); // JSON: una única escritura para todo el lote (lanza si falla)
  return lista;
}

// Borra una fila por id (CRUD completo). Devuelve la fila borrada o null.
function remove(name, id) {
  const items = readAll(name);
  const idx = items.findIndex((item) => item.id === id);
  if (idx === -1) return null;
  const [borrado] = items.splice(idx, 1);
  persistDelete(name, id);
  return borrado;
}

// Operación atómica multi-entidad (todo o nada). `fn` registra operaciones con
// upsert(name,row) / del(name,id); NADA se aplica hasta que fn termina sin
// lanzar. En BD se confirma en una transacción real; en JSON se reescriben los
// ficheros afectados solo al final. Lectura: readAll ve el estado ya confirmado
// (no las operaciones en curso de la propia transacción).
async function transaction(fn) {
  const ops = [];
  const api = {
    upsert: (name, row) => { if (!row || row.id == null) throw new Error(`upsert sin id en '${name}'`); ops.push({ tipo: "upsert", name, row }); },
    del: (name, id) => ops.push({ tipo: "del", name, id }),
    readAll,
  };
  await fn(api); // si lanza, no se aplica nada

  if (usingDb) {
    await db.tx(async (txdb) => {
      for (const o of ops) {
        if (o.tipo === "upsert") await txdb.upsert(o.name, o.row);
        else await txdb.del(o.name, o.id);
      }
    });
  }
  // Aplica a la caché (y a los ficheros en modo JSON) una vez confirmado.
  const tocadas = new Set();
  for (const o of ops) {
    const arr = readAll(o.name);
    const i = arr.findIndex((x) => x.id === (o.tipo === "upsert" ? o.row.id : o.id));
    if (o.tipo === "upsert") { if (i === -1) arr.push(o.row); else arr[i] = o.row; }
    else if (i !== -1) arr.splice(i, 1);
    tocadas.add(o.name);
  }
  if (!usingDb) tocadas.forEach((name) => escribirJSON(name));
}

function nextId(prefix, name) {
  // Id único e INMUTABLE, sin depender de length (que reutilizaba ids tras un
  // borrado y colisionaba al insertar por lote o en concurrencia · datos.1/2/10).
  // Forma: prefijo-<tiempo base36>-<aleatorio>. El tiempo da orden aproximado de
  // creación; el aleatorio garantiza unicidad aunque coincida el milisegundo.
  const t = Date.now().toString(36);
  const r = crypto.randomBytes(5).toString("hex"); // 40 bits aleatorios
  return `${prefix}-${t}-${r}`;
}

// Entidades cuya caché divergió del almacén durable por un guardado fallido.
function divergencias() { return [...divergentes]; }

// RECONCILIACIÓN (persistencia): re-hidrata la caché desde el almacén DURABLE
// (PostgreSQL o el fichero JSON), descartando los cambios en memoria que NO se
// llegaron a guardar. Es la salida tras un guardado fallido: en vez de dejar la
// caché "mintiendo" por delante del disco/BD, se vuelve a la última verdad durable.
// Nota: el cambio que falló se PIERDE a propósito (falló su guardado); hay que
// reintentarlo. Sin argumento reconcilia todas las entidades divergentes.
async function reconciliar(name) {
  const nombres = name ? [name] : [...divergentes];
  for (const n of nombres) {
    cache[n] = usingDb ? await db.loadAll(n) : readFile(n);
    divergentes.delete(n);
  }
  return nombres;
}

// Estado de persistencia SIN secretos (para /api/salud, arranque y backup).
function persistenceInfo() {
  return {
    modo: usingDb ? "postgres" : "json",
    aislado: DATA_DIR !== SEED_DIR, // true en tests / entorno de pruebas
    data_dir: path.basename(DATA_DIR), // solo el nombre, nunca la ruta completa
    db_configurada: !!process.env.DATABASE_URL,
    db_conexion_fallida: dbConnectFailed,
    divergencias: [...divergentes], // entidades con caché por delante del almacén durable
  };
}

// Hook SOLO para tests: fuerza el modo BD/JSON sin un Postgres real.
function __setUsingDbForTests(v) { usingDb = !!v; }

module.exports = { init, readAll, writeAll, findById, update, insert, insertMany, remove, flush, transaction, nextId, readSeed, DATA_DIR, SEED_DIR, ENTITIES, isUsingDb: () => usingDb, persistenceInfo, reconciliar, divergencias, __setUsingDbForTests };
