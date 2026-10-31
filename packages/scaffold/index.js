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

function leerSql(dir) {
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
async function proyecto(args) {
  const rutaConfig = resolve(args.config);
  const raiz = dirname(rutaConfig);
  if (!existsSync(rutaConfig)) {
    throw new ScaffoldError(t(`no existe ${rutaConfig}: crea uno con \`brasa init\``, `${rutaConfig} does not exist: create one with \`brasa init\``));
  }
  const config = { ...POR_DEFECTO, ...JSON.parse(readFileSync(rutaConfig, "utf8")) };
  const brasa = await cargarBrasa(raiz);
  const dirConsultas = resolve(raiz, config.queries);
  const salida = brasa.compile({
    dialect: config.dialect,
    migrate: config.migrate,
    migrations: leerSql(resolve(raiz, config.migrations)),
    queries: leerSql(dirConsultas),
  });
  if (salida.code === null) {
    throw new ScaffoldError(t("el esquema o las consultas tienen errores: corre `brasa generate` para verlos", "the schema or the queries have errors: run `brasa generate` to see them"));
  }
  if (!salida.tables) {
    throw new ScaffoldError(t("este brasa-sql no describe las tablas: actualízalo", "this brasa-sql does not describe tables: update it"));
  }
  return {
    rutaConfig,
    raiz,
    config,
    brasa,
    salida,
    dirConsultas,
    mysql: config.dialect === "mysql",
    out: resolve(raiz, config.out),
    pool: join(raiz, "src", "pool.ts"),
    ayuda: join(raiz, "src", "resources", "grid.ts"),
  };
}

/**
 * Los archivos de una tabla y lo que llevan. Lanza `ScaffoldError` si no se
 * puede generar. Con `reutilizar`, una tabla que ya tiene sus cinco consultas
 * y su `resources/<tabla>.ts` los conserva y solo recibe rutas nuevas.
 */
function planTabla(p, tabla, { prefijo, force, reutilizar }) {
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

/** Escribe los planes y lo común (el pool, el ayudante de la grilla); devuelve lo escrito. */
function escribir(p, planes, extra = {}) {
  const escritos = [];
  const poner = (archivo, contenido) => {
    mkdirSync(dirname(archivo), { recursive: true });
    writeFileSync(archivo, contenido);
    escritos.push(archivo);
  };
  for (const plan of planes) {
    for (const [k, contenido] of Object.entries(plan.contenidos)) poner(plan.archivos[k], contenido);
  }
  for (const [archivo, contenido] of Object.entries(extra)) poner(archivo, contenido);
  if (!existsSync(p.ayuda)) poner(p.ayuda, ayudaRejilla());
  if (!existsSync(p.pool)) poner(p.pool, piscina({ mysql: p.mysql, migrate: p.config.migrate, db: importar(p.pool, p.out) }));
  return escritos;
}

/** El módulo de brasa con las consultas nuevas, y lo que falta en el proyecto. */
function terminar(p, escritos, listo) {
  const generado = spawnSync(process.execPath, [p.brasa.bin, "generate", "--config", p.rutaConfig], { cwd: p.raiz, stdio: "inherit" });
  if (generado.status !== 0) {
    throw new ScaffoldError(t("brasa no pudo generar el módulo con las consultas nuevas (arriba, el error)", "brasa could not generate the module with the new queries (the error is above)"));
  }
  for (const f of escritos) console.log(`  ${relative(process.cwd(), f)}`);
  const paquete = existsSync(join(p.raiz, "package.json")) ? JSON.parse(readFileSync(join(p.raiz, "package.json"), "utf8")) : {};
  const deps = { ...paquete.dependencies, ...paquete.devDependencies };
  const faltan = (p.mysql ? ["mysql2"] : ["pg", "@types/pg"]).concat("@types/node").filter((d) => !deps[d]);
  console.log("");
  console.log(listo);
  if (faltan.length) console.log(t(`Falta instalar: stil add ${faltan.join(" ")}`, `Still to install: npm i ${faltan.join(" ")}`));
  if (!/mode:\s*["']server["']/.test(leer(join(p.raiz, "vite.config.ts")))) {
    console.log(t('Las acciones necesitan servidor: ascua({ site: { mode: "server" } }) en vite.config.ts', 'Actions need a server: ascua({ site: { mode: "server" } }) in vite.config.ts'));
  }
}

/** `--admin`: todas las tablas bajo /admin, con su panel y su contraseña. */
function admin(p, args) {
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

  const escritos = escribir(p, planes, extra);
  const cuantas = incluidas.length === 1 ? t("1 tabla", "1 table") : t(`${incluidas.length} tablas`, `${incluidas.length} tables`);
  terminar(p, escritos, t(`Listo: /admin con ${cuantas} (${planes.length} nuevas).`, `Done: /admin with ${cuantas} (${planes.length} new).`));
  for (const plan of planes.filter((x) => x.reusa)) {
    console.log(t(`  ${plan.tabla}: usa las consultas y el formulario que ya tenía`, `  ${plan.tabla}: uses the queries and form it already had`));
  }
  for (const x of saltadas) console.log(t(`  fuera: ${x.name}: ${x.reason}`, `  left out: ${x.name}: ${x.reason}`));
  console.log(t("Pide usuario y contraseña: define ADMIN_PASSWORD (y ADMIN_USER, «admin» por defecto). Sin ella, /admin es un 404.", "It asks for a user and password: set ADMIN_PASSWORD (and ADMIN_USER, \"admin\" by default). Without it, /admin is a 404."));
  return 0;
}

export async function main(argv = process.argv.slice(2)) {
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
  terminar(p, escribir(p, [plan]), t(`Listo: ${plan.base} en el sitio.`, `Done: ${plan.base} on the site.`));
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
