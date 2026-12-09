// FUENTE ÚNICA de las tareas del CIERRE DIARIO del local (checklist secuencial,
// obligatorio y en orden). El orden de este fichero ES el orden de ejecución: la
// tarea n solo puede completarse cuando están hechas las n-1 anteriores (control
// en servidor, no solo en botones). Si se cambia la lista, el motor y la pantalla
// se adaptan solos (no hay números de tarea escritos a mano en otro sitio).
//
// Cada bloque puede llevar un `aviso` fijo (indicación de seguridad que se muestra
// siempre en ese bloque, p. ej. no mezclar productos de limpieza).

const BLOQUES = [
  {
    bloque: "Terraza",
    tareas: [
      "Desmontar las mesas del exterior y guardar las palomillas.",
      "Apilar las mesas con cuidado, sin arañar ninguna superficie.",
      "Guardar los cojines apilados.",
      "Limpiar los taburetes y guardarlos boca arriba sobre el cojín de la derecha según entras.",
      "Cerrar las sombrillas, sacarlas de sus bases y guardarlas dentro, sobre el cojín interior, sin arañar nada.",
      "Guardar las bases de las sombrillas levantándolas, sin arrastrarlas.",
      "Barrer la terraza.",
    ],
  },
  {
    bloque: "Sala",
    tareas: [
      "Limpiar las mesas.",
      "Limpiar los pies de las mesas con alcohol y un trapo.",
      "Limpiar los bancos.",
      "Apilar las sillas del interior con cuidado.",
      "Barrer y aspirar todos los rincones.",
      "Limpiar los rodapiés y comprobar que no quedan restos.",
      "Pulir las puertas con vinagre.",
    ],
  },
  {
    bloque: "Cocina y lavavajillas",
    tareas: [
      "Limpiar la estación de cocina y todas las herramientas de trabajo.",
      "Limpiar a fondo debajo del fregadero, insistiendo en todas las esquinas donde se acumula suciedad.",
      "Limpiar debajo del horno y todas sus esquinas.",
      "Limpiar muy bien el carro donde está la Thermomix, incluyendo superficie, baldas y rincones.",
      "Limpiar la plancha siguiendo el procedimiento del equipo y dejarla apagada.",
      "Limpiar el horno siguiendo el procedimiento del equipo y dejarlo apagado.",
      "Vaciar, apagar y limpiar el lavavajillas siguiendo el procedimiento del equipo.",
    ],
  },
  {
    bloque: "Expositor y conservación",
    tareas: [
      "Retirar todas las migas y limpiar el expositor de repostería.",
      "Guardar los panes.",
      "Guardar los croissants.",
      "Guardar las galletas.",
      "Comprobar que todos los alimentos quedan guardados y correctamente filmados.",
      "Revisar una por una que todas las neveras quedan bien cerradas.",
      "Revisar que el congelador queda bien cerrado.",
    ],
  },
  {
    bloque: "Estación de café",
    tareas: [
      "Limpiar la cafetera.",
      "Limpiar los molinos.",
      "Limpiar y recoger todas las herramientas de trabajo de la estación de café.",
    ],
  },
  {
    bloque: "Baño",
    aviso: "No mezclar lejía con vinagre, alcohol ni otros productos.",
    tareas: [
      "Jabonar y desinfectar el baño.",
      "Limpiar y desinfectar el váter con lejía.",
      "Limpiar el fregadero.",
      "Limpiar el lavamanos con alcohol, sobre la superficie previamente aclarada y seca.",
    ],
  },
  {
    bloque: "Almacén y suelos",
    tareas: [
      "Ordenar el almacén y colocar cada cosa en su sitio.",
      "Colocar las cajas en su lugar y comprobar que no queda nada tirado por el suelo.",
      "Barrer el almacén.",
      "Fregar el almacén.",
      "Fregar todo el suelo del local, avanzando hacia la salida.",
    ],
  },
  {
    bloque: "Caja",
    tareas: [
      "Hacer el cierre Z.",
      "Enviar el cierre Z a Jon.",
    ],
  },
  {
    bloque: "Comprobación final",
    tareas: [
      "Comprobar de nuevo que el horno y la plancha están apagados.",
      "Comprobar que el lavavajillas está vacío, limpio y apagado.",
      "Comprobar que todos los aires acondicionados están apagados.",
      "Comprobar que la ventana está bien cerrada.",
      "Salir y cerrar la puerta, comprobando que queda bien cerrada.",
      "Llamar a Jon para confirmar el cierre.",
    ],
  },
];

// Lista plana, numerada 1..N en orden. n es el identificador estable de la tarea.
const TAREAS = [];
let _n = 0;
for (let b = 0; b < BLOQUES.length; b++) {
  const blk = BLOQUES[b];
  for (let i = 0; i < blk.tareas.length; i++) {
    _n += 1;
    TAREAS.push({
      n: _n,
      bloque: blk.bloque,
      bloque_idx: b,
      primera_del_bloque: i === 0,
      aviso: i === 0 ? blk.aviso || "" : "", // el aviso del bloque va con su primera tarea
      texto: blk.tareas[i],
    });
  }
}

const TOTAL = TAREAS.length; // 48

function tareaPorN(n) {
  return TAREAS.find((t) => t.n === Number(n)) || null;
}

module.exports = { BLOQUES, TAREAS, TOTAL, tareaPorN };
