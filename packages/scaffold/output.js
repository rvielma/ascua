/**
 * La salida de los generadores, como la de Rails: la acción alineada a la
 * derecha en una columna de 12, con color si es una terminal.
 *
 *       invoke  model
 *       create    db/migrations/20261201154500_create_posts.sql
 */

const color = process.stdout.isTTY && !process.env.NO_COLOR;

const TONOS = {
  create: "32",
  update: "33",
  route: "33",
  force: "33",
  run: "34",
  identical: "34",
  exists: "34",
  skip: "33",
  remove: "31",
  error: "31",
  invoke: "1",
};

const pintar = (accion, s) => (color && TONOS[accion] ? `\x1b[${TONOS[accion]}m${s}\x1b[0m` : s);
export const tenue = (s) => (color ? `\x1b[2m${s}\x1b[0m` : s);

/** Una línea: `decir("create", "src/pool.ts", 1)`. */
export function decir(accion, texto, nivel = 0) {
  console.log(`${pintar(accion, accion.padStart(12))}  ${"  ".repeat(nivel)}${texto}`);
}
