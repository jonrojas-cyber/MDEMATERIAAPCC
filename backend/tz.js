// Zona horaria del negocio (Málaga). El servidor (Render) corre en UTC, así que
// cualquier fecha que se MUESTRA hay que convertirla a Europe/Madrid — que
// maneja solo el cambio verano/invierno (CEST +2 / CET +1). Se guarda en UTC
// (ISO), se muestra en Madrid. Nunca formatear con getHours()/getDate() a pelo.
const TZ = "Europe/Madrid";

// Devuelve las partes de fecha/hora en la zona de Málaga: {year, month, day,
// hour, minute, second} como cadenas de 2 dígitos (year de 4).
function partes(iso) {
  const d = iso instanceof Date ? iso : new Date(iso);
  if (isNaN(d.getTime())) return null;
  const fmt = new Intl.DateTimeFormat("es-ES", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  });
  const o = {};
  for (const p of fmt.formatToParts(d)) if (p.type !== "literal") o[p.type] = p.value;
  if (o.hour === "24") o.hour = "00"; // algunos runtimes devuelven 24 para medianoche
  return o;
}

// Hora del día en Málaga como decimal (p. ej. 14:30 → 14.5). Para proyecciones
// del día (fracción de jornada) hay que usar ESTA, no getHours() (que da UTC en Render).
function horaDecimal(iso) {
  const p = partes(iso);
  return p ? Number(p.hour) + Number(p.minute) / 60 : 0;
}

// Fecha "YYYY-MM-DD" del día en Málaga (para agrupar por día local, no por UTC).
function fechaLocal(iso) {
  const p = partes(iso);
  return p ? `${p.year}-${p.month}-${p.day}` : null;
}

// Fecha y hora para MOSTRAR en la zona de Málaga: "DD/MM/YYYY HH:MM" (sin
// segundos) o "DD/MM/YYYY HH:MM:SS" (con) — nunca con getHours()/getDate() a pelo.
function fechaHora(iso, conSegundos) {
  const p = partes(iso);
  if (!p) return "";
  const base = `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
  return conSegundos ? `${base}:${p.second}` : base;
}

// Duración legible a partir de milisegundos (p. ej. "1 h 23 min", "12 min 4 s").
function duracion(ms) {
  const s = Math.max(0, Math.round(Number(ms) || 0) / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const seg = Math.floor(s % 60);
  if (h > 0) return `${h} h ${m} min`;
  if (m > 0) return `${m} min ${seg} s`;
  return `${seg} s`;
}

module.exports = { TZ, partes, horaDecimal, fechaLocal, fechaHora, duracion };
