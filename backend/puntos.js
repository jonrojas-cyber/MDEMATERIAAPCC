// MOTOR DE PUNTOS · fidelización de clientes. ÚNICA fuente de la regla de puntos:
// no se duplica el cálculo en ningún otro sitio. Reglas configurables (entidad
// `config`, editables desde la app):
//   · puntos_por_euro: puntos que gana el cliente por cada 1 € gastado (def. 1).
//   · puntos_canje:    puntos que equivalen a 1 € de descuento (def. 100 → 100 pts = 1 €).
// Todo en enteros de puntos; el valor en € se redondea SIEMPRE a la baja (nunca se
// regala céntimo de más al canjear).

const store = require("./data-store");

const DEF = { puntos_por_euro: 1, puntos_canje: 100 };

// Lee las reglas vigentes (config inyectable para tests). Valores inválidos → defecto.
function reglas(cfg) {
  const list = cfg || store.readAll("config") || [];
  const g = (id, def) => {
    const c = list.find((x) => x && x.id === id);
    const v = c ? Number(c.valor) : NaN;
    return Number.isFinite(v) && v > 0 ? v : def;
  };
  return {
    puntos_por_euro: g("puntos_por_euro", DEF.puntos_por_euro),
    puntos_canje: g("puntos_canje", DEF.puntos_canje),
  };
}

// Puntos que se GANAN por un importe de compra (€). Se redondea a la baja: el punto
// se gana al completar cada unidad de la regla, no por fracciones.
function puntosPorImporte(importe, r) {
  const imp = Number(importe) || 0;
  if (imp <= 0) return 0;
  const ppe = (r || reglas()).puntos_por_euro || DEF.puntos_por_euro;
  return Math.floor(imp * ppe);
}

// Valor en € de un saldo de puntos (a la baja al céntimo).
function valorEuros(puntos, r) {
  const p = Math.max(0, Math.floor(Number(puntos) || 0));
  const canje = (r || reglas()).puntos_canje || DEF.puntos_canje;
  return Math.floor((p / canje) * 100) / 100;
}

// Puntos necesarios para un descuento de X € (hacia arriba: nunca se cobra de menos
// en puntos por un euro de descuento).
function puntosParaEuros(euros, r) {
  const e = Math.max(0, Number(euros) || 0);
  const canje = (r || reglas()).puntos_canje || DEF.puntos_canje;
  return Math.ceil(e * canje);
}

// Canje: dado un saldo y los puntos que se quieren gastar, devuelve cuántos puntos
// se descuentan de verdad (nunca más que el saldo) y el descuento en € resultante.
function calcularCanje(saldo, puntosPedidos, r) {
  const s = Math.max(0, Math.floor(Number(saldo) || 0));
  let p = Math.max(0, Math.floor(Number(puntosPedidos) || 0));
  if (p > s) p = s;                      // no se puede canjear más de lo que hay
  const rr = r || reglas();
  const canje = rr.puntos_canje || DEF.puntos_canje;
  // Solo se canjean múltiplos completos de la regla (p. ej. de 100 en 100): el resto
  // se queda como saldo, no se pierde.
  const usados = Math.floor(p / canje) * canje;
  const euros = valorEuros(usados, rr);
  return { puntos_usados: usados, euros_descuento: euros, saldo_restante: s - usados };
}

module.exports = { reglas, puntosPorImporte, valorEuros, puntosParaEuros, calcularCanje, DEF };
