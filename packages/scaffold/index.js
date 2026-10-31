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

import { analizar, ayudaRejilla, consultasSql, nombres, piscina, recurso, rejilla, rutas, ScaffoldError, t } from "./generate.js";

const AYUDA = t(
  `Uso: ascua-scaffold <tabla> [opciones]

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
  --force           reescribe los archivos que ya existan
  -h, --help        esta ayuda`,
  `Usage: ascua-scaffold <table> [options]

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
  --force           overwrite files that already exist
  -h, --help        this help`,
);

const POR_DEFECTO = { dialect: "postgres", migrations: "db/migrations", queries: "db/queries", out: "src/db.ts", migrate: true };

/** `["posts", "--force"]` → `{ table: "posts", force: true }`. */
export function leerArgumentos(argv) {
  const salida = { table: undefined, config: "brasa.json", force: false, ayuda: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") salida.ayuda = true;
    else if (a === "--force") salida.force = true;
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

export async function main(argv = process.argv.slice(2)) {
  const args = leerArgumentos(argv);
  if (args.ayuda || !args.table) {
    console.log(AYUDA);
    return args.ayuda ? 0 : 1;
  }

  const rutaConfig = resolve(args.config);
  const raiz = dirname(rutaConfig);
  if (!existsSync(rutaConfig)) {
    throw new ScaffoldError(t(`no existe ${rutaConfig}: crea uno con \`brasa init\``, `${rutaConfig} does not exist: create one with \`brasa init\``));
  }
  const config = { ...POR_DEFECTO, ...JSON.parse(readFileSync(rutaConfig, "utf8")) };
  const mysql = config.dialect === "mysql";
  const dirMigraciones = resolve(raiz, config.migrations);
  const dirConsultas = resolve(raiz, config.queries);
  const out = resolve(raiz, config.out);

  const brasa = await cargarBrasa(raiz);
  const migrations = leerSql(dirMigraciones);
  const queries = leerSql(dirConsultas);
  const salida = brasa.compile({ dialect: config.dialect, migrate: config.migrate, migrations, queries });
  if (salida.code === null) {
    throw new ScaffoldError(t("el esquema o las consultas tienen errores: corre `brasa generate` para verlos", "the schema or the queries have errors: run `brasa generate` to see them"));
  }
  if (!salida.tables) {
    throw new ScaffoldError(t("este brasa-sql no describe las tablas: actualízalo", "this brasa-sql does not describe tables: update it"));
  }

  const tabla = salida.tables.find((x) => x.name === args.table) ?? salida.tables.find((x) => x.name.toLowerCase() === args.table.toLowerCase());
  if (!tabla) {
    const hay = salida.tables.filter((x) => !x.view).map((x) => x.name);
    throw new ScaffoldError(
      t(`no hay una tabla \`${args.table}\` en las migraciones. Hay: ${hay.join(", ") || "ninguna"}`, `there is no \`${args.table}\` table in the migrations. There are: ${hay.join(", ") || "none"}`),
    );
  }

  const a = analizar(tabla, { mysql });
  const n = nombres(tabla);
  // Con --force, las del archivo que se va a reescribir no cuentan.
  const propio = join(dirConsultas, `${tabla.name}.sql`);
  const ajenas = salida.queries.filter((x) => !(args.force && resolve(x.file) === propio));
  const repetidas = [n.list, n.get, n.create, n.update, n.delete].filter((q) => ajenas.some((x) => x.name === q));
  const enPropio = repetidas.filter((q) => salida.queries.some((x) => x.name === q && resolve(x.file) === propio));
  if (repetidas.length && enPropio.length === repetidas.length) {
    // Las del ejemplo de `brasa init`, por ejemplo: están en el archivo que se va a escribir.
    const archivo = relative(process.cwd(), propio);
    throw new ScaffoldError(
      t(`${archivo} ya tiene ${repetidas.join(", ")}. Con --force se reemplaza ese archivo`, `${archivo} already has ${repetidas.join(", ")}. Use --force to replace that file`),
    );
  }
  if (repetidas.length) {
    throw new ScaffoldError(
      t(`ya hay consultas con estos nombres: ${repetidas.join(", ")}. Quita esas o genera otra tabla`, `queries with these names already exist: ${repetidas.join(", ")}. Remove them or scaffold another table`),
    );
  }

  const carpeta = tabla.name.replace(/_/g, "-").toLowerCase();
  if (carpeta === "grid") {
    throw new ScaffoldError(t("una tabla `grid` chocaría con src/resources/grid.ts, que comparten las grillas", "a `grid` table would clash with src/resources/grid.ts, which the grids share"));
  }
  // Los enums de Postgres tienen su `<x>Values` en el módulo; los de MySQL
  // (`ENUM('a','b')` en la columna), no: sus valores van escritos.
  const enums = new Set(mysql ? [] : tabla.columns.filter((c) => c.kind === "enum").map((c) => c.sqlType));

  const archivos = {
    sql: join(dirConsultas, `${tabla.name}.sql`),
    recurso: join(raiz, "src", "resources", `${carpeta}.ts`),
    index: join(raiz, "src", "routes", carpeta, "index.ts"),
    nuevo: join(raiz, "src", "routes", carpeta, "new.ts"),
    editar: join(raiz, "src", "routes", carpeta, "[id].ts"),
    rejilla: join(raiz, "src", "routes", carpeta, "grid.ts"),
    pool: join(raiz, "src", "pool.ts"),
    ayuda: join(raiz, "src", "resources", "grid.ts"),
  };
  const existentes = Object.entries(archivos).filter(([k, f]) => k !== "pool" && k !== "ayuda" && existsSync(f));
  if (existentes.length && !args.force) {
    throw new ScaffoldError(
      t(`ya existen: ${existentes.map(([, f]) => relative(raiz, f)).join(", ")}. Usa --force para reescribirlos`, `already exist: ${existentes.map(([, f]) => relative(raiz, f)).join(", ")}. Use --force to overwrite them`),
    );
  }

  const r = rutas(tabla, a, n, {
    db: { index: importar(archivos.index, out), nested: importar(archivos.nuevo, out) },
    pool: { index: importar(archivos.index, archivos.pool), nested: importar(archivos.nuevo, archivos.pool) },
    resource: { nested: importar(archivos.nuevo, archivos.recurso) },
    base: `/${carpeta}`,
  });
  const contenidos = {
    sql: consultasSql(tabla, a, n),
    recurso: recurso(tabla, a, n, { db: importar(archivos.recurso, out), enums }),
    index: r.index,
    nuevo: r.nuevo,
    editar: r.editar,
    rejilla: rejilla(tabla, a, n, {
      db: importar(archivos.rejilla, out),
      pool: importar(archivos.rejilla, archivos.pool),
      resource: importar(archivos.rejilla, archivos.recurso),
      grid: importar(archivos.rejilla, archivos.ayuda),
      base: `/${carpeta}`,
      enums,
    }),
  };
  const escritos = [];
  for (const [k, contenido] of Object.entries(contenidos)) {
    mkdirSync(dirname(archivos[k]), { recursive: true });
    writeFileSync(archivos[k], contenido);
    escritos.push(archivos[k]);
  }
  if (!existsSync(archivos.ayuda)) {
    writeFileSync(archivos.ayuda, ayudaRejilla());
    escritos.push(archivos.ayuda);
  }
  if (!existsSync(archivos.pool)) {
    writeFileSync(archivos.pool, piscina({ mysql, migrate: config.migrate, db: importar(archivos.pool, out) }));
    escritos.push(archivos.pool);
  }

  // El módulo de brasa, con las consultas nuevas.
  const generado = spawnSync(process.execPath, [brasa.bin, "generate", "--config", rutaConfig], { cwd: raiz, stdio: "inherit" });
  if (generado.status !== 0) {
    throw new ScaffoldError(t("brasa no pudo generar el módulo con las consultas nuevas (arriba, el error)", "brasa could not generate the module with the new queries (the error is above)"));
  }

  for (const f of escritos) console.log(`  ${relative(process.cwd(), f)}`);
  const paquete = existsSync(join(raiz, "package.json")) ? JSON.parse(readFileSync(join(raiz, "package.json"), "utf8")) : {};
  const deps = { ...paquete.dependencies, ...paquete.devDependencies };
  const faltan = (mysql ? ["mysql2"] : ["pg", "@types/pg"]).concat("@types/node").filter((d) => !deps[d]);
  console.log("");
  console.log(t(`Listo: /${carpeta} en el sitio.`, `Done: /${carpeta} on the site.`));
  if (faltan.length) console.log(t(`Falta instalar: stil add ${faltan.join(" ")}`, `Still to install: npm i ${faltan.join(" ")}`));
  if (!/mode:\s*["']server["']/.test(leer(join(raiz, "vite.config.ts")))) {
    console.log(t('Las acciones necesitan servidor: ascua({ site: { mode: "server" } }) en vite.config.ts', 'Actions need a server: ascua({ site: { mode: "server" } }) in vite.config.ts'));
  }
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
