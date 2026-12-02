#!/usr/bin/env node
/**
 * ascua-scaffold: de una tabla a un recurso con lista, alta, edición y baja.
 *
 *   stil exec ascua-scaffold posts
 *   npx ascua-scaffold posts
 *
 * Lee el esquema con el `brasa-sql` del proyecto (las migraciones de
 * `brasa.json`), escribe las consultas, vuelve a generar el módulo de brasa y
 * escribe el esquema del formulario y las rutas. Sin dependencias propias.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { decir } from "./output.js";
import { analizar, ayudaRejilla, camel, consultaOpciones, consultasSql, datosAdmin, guardiaAdmin, marcoAdmin, nombres, panelAdmin, piscina, recurso, rejilla, rutas, ScaffoldError, t } from "./generate.js";

const AYUDA = t(
  `Uso: ascua-scaffold <tabla> [opciones]
     ascua-scaffold --admin [opciones]

Genera, a partir de una tabla de las migraciones de brasa:
  db/queries/<tabla>.sql          List, Get, Create, Update y Delete
  src/resources/<tabla>.ts        el esquema del formulario y sus campos
  src/routes/<tabla>/index.ts     la lista, paginada
  src/routes/<tabla>/new.ts       el alta
  src/routes/<tabla>/[id].ts      la edición y la baja
  src/routes/<tabla>/grid.ts      todas las filas editables a la vez
  src/resources/grid.ts           leer lo que manda una grilla, si no existe
  src/pool.ts                     el pool de la base, si no existe

Opciones:
  --config <ruta>   el brasa.json (por defecto, el del directorio actual)
  --admin           todas las tablas bajo /admin, con su panel; pide ADMIN_PASSWORD
  --force           reescribe los archivos que ya existan
  -h, --help        esta ayuda`,
  `Usage: ascua-scaffold <table> [options]
       ascua-scaffold --admin [options]

Generates, from a table in the brasa migrations:
  db/queries/<table>.sql          List, Get, Create, Update and Delete
  src/resources/<table>.ts        the form schema and its fields
  src/routes/<table>/index.ts     the list, paginated
  src/routes/<table>/new.ts       creating
  src/routes/<table>/[id].ts      editing and deleting
  src/routes/<table>/grid.ts      every row editable at once
  src/resources/grid.ts           reading what a grid sends, if missing
  src/pool.ts                     the database pool, if missing

Options:
  --config <path>   the brasa.json (default: the one in the current directory)
  --admin           every table under /admin, with a dashboard; asks for ADMIN_PASSWORD
  --force           overwrite files that already exist
  -h, --help        this help`,
);

const POR_DEFECTO = { dialect: "postgres", migrations: "db/migrations", queries: "db/queries", out: "src/db.ts", migrate: true };

/** `["posts", "--force"]` → `{ table: "posts", force: true }`. */
export function leerArgumentos(argv) {
  const salida = { table: undefined, config: "brasa.json", force: false, admin: false, ayuda: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") salida.ayuda = true;
    else if (a === "--force") salida.force = true;
    else if (a === "--admin") salida.admin = true;
    else if (a === "--config") salida.config = argv[++i];
    else if (a.startsWith("--config=")) salida.config = a.slice("--config=".length);
    else if (!a.startsWith("-") && salida.table === undefined) salida.table = a;
    else throw new ScaffoldError(t(`opción desconocida: ${a}`, `unknown option: ${a}`));
  }
  return salida;
}

/** El `brasa-sql` del proyecto: el mismo que genera su módulo. */
async function cargarBrasa(raiz) {
  const require = createRequire(join(raiz, "package.json"));
  let entrada;
  try {
    entrada = require.resolve("brasa-sql");
  } catch {
    throw new ScaffoldError(t("falta brasa-sql en el proyecto: stil add -D brasa-sql", "brasa-sql is missing from the project: npm i -D brasa-sql"));
  }
  const brasa = await import(pathToFileURL(entrada).href);
  const bin = join(dirname(entrada), "bin", "brasa.js");
  return { compile: brasa.compile, bin };
}

export function leerSql(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => n.endsWith(".sql"))
    .sort()
    .map((n) => ({ name: relative(process.cwd(), join(dir, n)), content: readFileSync(join(dir, n), "utf8") }));
}

/** Una importación relativa de TypeScript con extensión `.js`, como pide `nodenext`. */
function importar(desde, hacia) {
  let r = relative(dirname(desde), hacia).replace(/\\/g, "/").replace(/\.ts$/, ".js");
  if (!r.startsWith(".")) r = `./${r}`;
  return r;
}

/** brasa.json, el esquema y el brasa del proyecto. */
export async function proyecto(args) {
  const rutaConfig = resolve(args.config);
  const raiz = dirname(rutaConfig);
  if (!existsSync(rutaConfig)) {
    throw new ScaffoldError(t(`no existe ${rutaConfig}: crea uno con \`brasa init\``, `${rutaConfig} does not exist: create one with \`brasa init\``));
  }
  const config = { ...POR_DEFECTO, ...JSON.parse(readFileSync(rutaConfig, "utf8")) };
  const brasa = await cargarBrasa(raiz);
  const p = {
    rutaConfig,
    raiz,
    config,
    brasa,
    dirMigraciones: resolve(raiz, config.migrations),
    dirConsultas: resolve(raiz, config.queries),
    mysql: config.dialect === "mysql",
    out: resolve(raiz, config.out),
    pool: join(raiz, "src", "pool.ts"),
    ayuda: join(raiz, "src", "resources", "grid.ts"),
  };
  p.salida = compilar(p);
  if (!p.salida.tables) {
    throw new ScaffoldError(t("este brasa-sql no describe las tablas: actualízalo", "this brasa-sql does not describe tables: update it"));
  }
  return p;
}

/**
 * Compila el esquema con lo que hay en disco más `extra` (archivos que aún no
 * se escribieron), para saber antes de escribir nada si brasa lo acepta.
 */
export function compilar(p, extra = { migraciones: [], consultas: [] }) {
  const junto = (dir, nuevos) => {
    const enDisco = leerSql(dir).filter((f) => !nuevos.some((n) => resolve(n.name) === resolve(f.name)));
    return [...enDisco, ...nuevos].sort((a, b) => a.name.localeCompare(b.name));
  };
  const relativos = (lista) => lista.map((f) => ({ name: relative(process.cwd(), f.archivo), content: f.contenido }));
  const salida = p.brasa.compile({
    dialect: p.config.dialect,
    migrate: p.config.migrate,
    migrations: junto(p.dirMigraciones, relativos(extra.migraciones ?? [])),
    queries: junto(p.dirConsultas, relativos(extra.consultas ?? [])),
  });
  if (salida.code === null) {
    const errores = salida.diagnostics
      .filter((d) => d.severity === "error")
      .map((d) => `\n  ${d.file ? `${d.file}:${d.line}:${d.column}: ` : ""}${d.message}`)
      .join("");
    throw new ScaffoldError(t(`brasa no acepta el esquema o las consultas:${errores}`, `brasa rejects the schema or the queries:${errores}`));
  }
  return salida;
}

/**
 * Los archivos de una tabla y lo que llevan. Lanza `ScaffoldError` si no se
 * puede generar. Con `reutilizar`, una tabla que ya tiene sus cinco consultas
 * y su `resources/<tabla>.ts` los conserva y solo recibe rutas nuevas.
 */
export function planTabla(p, tabla, { prefijo, force, reutilizar }) {
  const a = analizar(tabla, { mysql: p.mysql, tablas: p.salida.tables });
  const n = nombres(tabla);
  const carpeta = tabla.name.replace(/_/g, "-").toLowerCase();
  if (carpeta === "grid") {
    throw new ScaffoldError(t("una tabla `grid` chocaría con src/resources/grid.ts, que comparten las grillas", "a `grid` table would clash with src/resources/grid.ts, which the grids share"));
  }
  // Los enums de Postgres tienen su `<x>Values` en el módulo; los de MySQL
  // (`ENUM('a','b')` en la columna), no: sus valores van escritos.
  const enums = new Set(p.mysql ? [] : tabla.columns.filter((c) => c.kind === "enum").map((c) => c.sqlType));

  const sql = join(p.dirConsultas, `${tabla.name}.sql`);
  const archivoRecurso = join(p.raiz, "src", "resources", `${carpeta}.ts`);
  // Una tabla puente no tiene Update: no hay nada que editar.
  const consultas = [n.list, n.get, n.create, ...(a.alEditar.length ? [n.update] : []), n.delete, ...a.relaciones.map((r) => consultaOpciones(n, r))];
  const hay = consultas.filter((q) => p.salida.queries.some((x) => x.name === q));
  // Un recurso de un ascua-scaffold anterior a las relaciones no trae `<x>Options`.
  const conOpciones = existsSync(archivoRecurso) && readFileSync(archivoRecurso, "utf8").includes(`function ${camel(n.uno)}Options(`);
  const reusa = reutilizar && !force && hay.length === consultas.length && conOpciones;
  if (reutilizar && !force && hay.length === consultas.length && existsSync(archivoRecurso) && !conOpciones) {
    throw new ScaffoldError(
      t(`${relative(p.raiz, archivoRecurso)} es de un ascua-scaffold anterior: regenéralo con \`ascua-scaffold ${tabla.name} --force\``, `${relative(p.raiz, archivoRecurso)} is from an older ascua-scaffold: regenerate it with \`ascua-scaffold ${tabla.name} --force\``),
    );
  }

  if (!reusa) {
    // Con --force, las del archivo que se va a reescribir no cuentan.
    const ajenas = p.salida.queries.filter((x) => !(force && resolve(x.file) === sql));
    const repetidas = consultas.filter((q) => ajenas.some((x) => x.name === q));
    const enPropio = repetidas.filter((q) => p.salida.queries.some((x) => x.name === q && resolve(x.file) === sql));
    if (repetidas.length && enPropio.length === repetidas.length) {
      // Las del ejemplo de `brasa init`, por ejemplo: están en el archivo que se va a escribir.
      const archivo = relative(process.cwd(), sql);
      throw new ScaffoldError(t(`${archivo} ya tiene ${repetidas.join(", ")}. Con --force se reemplaza ese archivo`, `${archivo} already has ${repetidas.join(", ")}. Use --force to replace that file`));
    }
    if (repetidas.length) {
      throw new ScaffoldError(t(`ya hay consultas con estos nombres: ${repetidas.join(", ")}. Quita esas o genera otra tabla`, `queries with these names already exist: ${repetidas.join(", ")}. Remove them or scaffold another table`));
    }
  }

  const dirRutas = join(p.raiz, "src", "routes", ...(prefijo ? [prefijo] : []), carpeta);
  const base = `${prefijo ? `/${prefijo}` : ""}/${carpeta}`;
  const archivos = {
    sql,
    recurso: archivoRecurso,
    index: join(dirRutas, "index.ts"),
    nuevo: join(dirRutas, "new.ts"),
    editar: join(dirRutas, "[id].ts"),
    rejilla: join(dirRutas, "grid.ts"),
  };
  if (reusa) {
    delete archivos.sql;
    delete archivos.recurso;
  }
  // Una tabla puente no tiene qué editar: no lleva grilla.
  if (!a.conGrilla) delete archivos.rejilla;
  const existentes = Object.values(archivos).filter((f) => existsSync(f));
  if (existentes.length && !force) {
    const lista = existentes.map((f) => relative(p.raiz, f)).join(", ");
    throw new ScaffoldError(t(`ya existen: ${lista}. Usa --force para reescribirlos`, `already exist: ${lista}. Use --force to overwrite them`));
  }

  const r = rutas(tabla, a, n, {
    db: { index: importar(archivos.index, p.out), nested: importar(archivos.nuevo, p.out) },
    pool: { index: importar(archivos.index, p.pool), nested: importar(archivos.nuevo, p.pool) },
    resource: { nested: importar(archivos.nuevo, archivoRecurso) },
    base,
  });
  const contenidos = {
    index: r.index,
    nuevo: r.nuevo,
    editar: r.editar,
  };
  if (a.conGrilla) {
    contenidos.rejilla = rejilla(tabla, a, n, {
      db: importar(archivos.rejilla, p.out),
      pool: importar(archivos.rejilla, p.pool),
      resource: importar(archivos.rejilla, archivoRecurso),
      grid: importar(archivos.rejilla, p.ayuda),
      base,
      enums,
    });
  }
  if (!reusa) {
    contenidos.sql = consultasSql(tabla, a, n);
    contenidos.recurso = recurso(tabla, a, n, { db: importar(archivoRecurso, p.out), enums });
  }
  return { tabla: tabla.name, base, archivos, contenidos, reusa, grilla: a.conGrilla };
}

/**
 * Los pasos de un plan, agrupados como los cuenta Rails: las consultas, el
 * recurso y las rutas, cada uno bajo su `invoke`.
 */
export function pasosDePlan(plan, { grupo = (g) => g } = {}) {
  const pasos = [];
  const poner = (g, k) => {
    if (plan.contenidos[k] !== undefined) pasos.push({ grupo: grupo(g), archivo: plan.archivos[k], contenido: plan.contenidos[k] });
  };
  poner("queries", "sql");
  poner("resource", "recurso");
  for (const k of ["index", "nuevo", "editar", "rejilla"]) poner("routes", k);
  if (plan.contenidos.rejilla !== undefined) pasos.at(-1).grilla = true;
  const rutasUrl = [plan.base, `${plan.base}/new`, `${plan.base}/:id`, ...(plan.grilla ? [`${plan.base}/grid`] : [])];
  pasos.push({ grupo: grupo("routes"), ruta: rutasUrl.join("  ") });
  return pasos;
}

/** Lo común que falta: el pool y el ayudante de las grillas. */
function pasosComunes(p, previos) {
  const pasos = [];
  if (!existsSync(p.pool)) pasos.push({ grupo: "database", archivo: p.pool, contenido: piscina({ mysql: p.mysql, migrate: p.config.migrate, db: importar(p.pool, p.out) }) });
  if (!existsSync(p.ayuda) && previos.some((x) => x.grilla)) pasos.push({ grupo: "grid", archivo: p.ayuda, contenido: ayudaRejilla() });
  return pasos;
}

const dentro = (dir, archivo) => !relative(dir, archivo).startsWith("..");

/**
 * Comprueba con brasa que las migraciones y consultas nuevas compilan, y solo
 * entonces escribe los archivos, regenera el módulo y lo cuenta. Si algo
 * falla antes de escribir, no queda nada a medias.
 */
export function aplicar(p, pasos) {
  pasos = [...pasos, ...pasosComunes(p, pasos)];
  const archivos = pasos.filter((x) => x.archivo);
  const extra = {
    migraciones: archivos.filter((x) => dentro(p.dirMigraciones, x.archivo)),
    consultas: archivos.filter((x) => dentro(p.dirConsultas, x.archivo)),
  };
  compilar(p, extra);

  const existian = new Set(archivos.filter((x) => existsSync(x.archivo)).map((x) => x.archivo));
  for (const x of archivos) {
    mkdirSync(dirname(x.archivo), { recursive: true });
    writeFileSync(x.archivo, x.contenido);
  }
  const generado = spawnSync(process.execPath, [p.brasa.bin, "generate", "--config", p.rutaConfig], { cwd: p.raiz, encoding: "utf8" });
  if (generado.status !== 0) {
    process.stderr.write(generado.stderr ?? "");
    throw new ScaffoldError(t("brasa no pudo generar el módulo (arriba, el error)", "brasa could not generate the module (the error is above)"));
  }

  // Agrupado en el orden en que aparece cada grupo; el módulo de brasa, tras las consultas.
  const grupos = [];
  for (const x of pasos) if (!grupos.includes(x.grupo)) grupos.push(x.grupo);
  const tocaModulo = extra.migraciones.length + extra.consultas.length > 0;
  let moduloContado = false;
  for (const g of grupos) {
    decir("invoke", g);
    const delGrupo = pasos.filter((y) => y.grupo === g);
    for (const x of delGrupo.filter((y) => y.archivo && !y.oculto)) decir(existian.has(x.archivo) ? "force" : "create", relative(process.cwd(), x.archivo), 1);
    for (const x of delGrupo.filter((y) => y.ruta)) decir("route", x.ruta, 1);
    const tieneSql = pasos.some((y) => y.grupo === g && y.archivo && (dentro(p.dirMigraciones, y.archivo) || dentro(p.dirConsultas, y.archivo)));
    if (tocaModulo && tieneSql && !moduloContado) {
      decir("update", relative(process.cwd(), p.out), 1);
      moduloContado = true;
    }
  }
}

/** Lo que falta en el proyecto para que lo generado funcione. */
function avisos(p) {
  const paquete = existsSync(join(p.raiz, "package.json")) ? JSON.parse(readFileSync(join(p.raiz, "package.json"), "utf8")) : {};
  const deps = { ...paquete.dependencies, ...paquete.devDependencies };
  const faltan = (p.mysql ? ["mysql2"] : ["pg", "@types/pg"]).concat("@types/node").filter((d) => !deps[d]);
  const lineas = [];
  if (faltan.length) lineas.push(t(`Falta instalar: stil add ${faltan.join(" ")}`, `Still to install: npm i ${faltan.join(" ")}`));
  if (!/mode:\s*["']server["']/.test(leer(join(p.raiz, "vite.config.ts")))) {
    lineas.push(t('Las acciones necesitan servidor: ascua({ site: { mode: "server" } }) en vite.config.ts', 'Actions need a server: ascua({ site: { mode: "server" } }) in vite.config.ts'));
  }
  if (lineas.length) console.log("");
  for (const l of lineas) console.log(l);
}

/** El final común: lo que falta en el proyecto, si falta algo. */
export function terminar(p) {
  avisos(p);
}

/** `--admin`: todas las tablas bajo /admin, con su panel y su contraseña. */
export function admin(p, args) {
  const planes = [];
  const saltadas = [];
  const conservadas = [];
  for (const tabla of p.salida.tables) {
    // Una tabla que ya tiene su página en el admin se queda como está.
    const carpeta = tabla.name.replace(/_/g, "-").toLowerCase();
    if (!args.force && existsSync(join(p.raiz, "src", "routes", "admin", carpeta, "index.ts"))) {
      conservadas.push({ name: tabla.name, path: `/admin/${carpeta}`, grid: existsSync(join(p.raiz, "src", "routes", "admin", carpeta, "grid.ts")) });
      continue;
    }
    try {
      planes.push(planTabla(p, tabla, { prefijo: "admin", force: args.force, reutilizar: true }));
    } catch (error) {
      if (!(error instanceof ScaffoldError)) throw error;
      saltadas.push({ name: tabla.name, reason: error.message });
    }
  }
  if (planes.length === 0 && conservadas.length === 0) {
    const motivos = saltadas.map((x) => `\n  ${x.name}: ${x.reason}`).join("");
    throw new ScaffoldError(t(`ninguna tabla se pudo generar:${motivos}`, `no table could be scaffolded:${motivos}`));
  }

  const dir = join(p.raiz, "src", "routes", "admin");
  const datos = join(p.raiz, "src", "resources", "admin.ts");
  // En el orden de las migraciones, las de antes y las nuevas.
  const orden = p.salida.tables.map((x) => x.name);
  const incluidas = [...conservadas, ...planes.map((x) => ({ name: x.tabla, path: x.base, grid: x.grilla }))].sort((a, b) => orden.indexOf(a.name) - orden.indexOf(b.name));
  const extra = { [datos]: datosAdmin(incluidas, saltadas) };
  const propios = {
    [join(dir, "_middleware.ts")]: guardiaAdmin(),
    [join(dir, "_layout.ts")]: marcoAdmin(importar(join(dir, "_layout.ts"), datos)),
    [join(dir, "index.ts")]: panelAdmin(importar(join(dir, "index.ts"), datos)),
  };
  // El panel, la barra y la contraseña son tuyos: se escriben si faltan.
  for (const [archivo, contenido] of Object.entries(propios)) {
    if (args.force || !existsSync(archivo)) extra[archivo] = contenido;
  }

  const pasos = planes.flatMap((plan) => pasosDePlan(plan, { grupo: () => `admin ${plan.base}` }));
  for (const [archivo, contenido] of Object.entries(extra)) pasos.push({ grupo: "admin", archivo, contenido });
  aplicar(p, pasos);
  const cuantas = incluidas.length === 1 ? t("1 tabla", "1 table") : t(`${incluidas.length} tablas`, `${incluidas.length} tables`);
  console.log("");
  console.log(t(`/admin con ${cuantas} (${planes.length} nuevas).`, `/admin with ${cuantas} (${planes.length} new).`));
  for (const plan of planes.filter((x) => x.reusa)) {
    console.log(t(`  ${plan.tabla}: usa las consultas y el formulario que ya tenía`, `  ${plan.tabla}: uses the queries and form it already had`));
  }
  for (const x of saltadas) console.log(t(`  fuera: ${x.name}: ${x.reason}`, `  left out: ${x.name}: ${x.reason}`));
  console.log(t("Pide usuario y contraseña: define ADMIN_PASSWORD (y ADMIN_USER, «admin» por defecto). Sin ella, /admin es un 404.", "It asks for a user and password: set ADMIN_PASSWORD (and ADMIN_USER, \"admin\" by default). Without it, /admin is a 404."));
  avisos(p);
  return 0;
}

/** Lo que es del comando `ascua`: así `stil dlx ascua-scaffold new blog` también sirve. */
const DE_ASCUA = new Set(["new", "g", "generate", "db:migrate", "routes", "server", "s"]);

export async function main(argv = process.argv.slice(2)) {
  if (DE_ASCUA.has(argv[0])) return (await import("./cli.js")).main(argv);
  const args = leerArgumentos(argv);
  if (args.ayuda || (!args.table && !args.admin)) {
    console.log(AYUDA);
    return args.ayuda ? 0 : 1;
  }
  const p = await proyecto(args);
  if (args.admin) return admin(p, args);

  const tabla = p.salida.tables.find((x) => x.name === args.table) ?? p.salida.tables.find((x) => x.name.toLowerCase() === args.table.toLowerCase());
  if (!tabla) {
    const hay = p.salida.tables.filter((x) => !x.view).map((x) => x.name);
    throw new ScaffoldError(t(`no hay una tabla \`${args.table}\` en las migraciones. Hay: ${hay.join(", ") || "ninguna"}`, `there is no \`${args.table}\` table in the migrations. There are: ${hay.join(", ") || "none"}`));
  }
  const plan = planTabla(p, tabla, { prefijo: "", force: args.force, reutilizar: false });
  aplicar(p, pasosDePlan(plan));
  terminar(p);
  return 0;
}

function leer(f) {
  return existsSync(f) ? readFileSync(f, "utf8") : "";
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().then(
    (codigo) => process.exit(codigo),
    (error) => {
      if (error instanceof ScaffoldError) {
        console.error(`ascua-scaffold: ${error.message}`);
        process.exit(1);
      }
      throw error;
    },
  );
}
