#!/usr/bin/env node
/**
 * `ascua`: los generadores y la base, como en Rails.
 *
 *   ascua new blog [-d mysql]
 *   ascua g controller Pages home about
 *   ascua g island Counter start:number
 *   ascua routes
 *   ascua server
 *   ascua g scaffold Post title:string! body:text published:boolean user:references
 *   ascua g model User name:string! email:string:uniq
 *   ascua g migration add_slug_to_posts
 *   ascua g scaffold posts          (de una tabla que ya existe)
 *   ascua g admin
 *   ascua db:migrate
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

import { ScaffoldError, t } from "./generate.js";
import { admin, aplicar, compilar, pasosDePlan, planTabla, proyecto, terminar } from "./index.js";
import { archivoDeRutas } from "./mvc.js";
import { leerCampos, migracionCrear, nombreTabla, selloLibre, serpiente } from "./migration.js";
import { decir } from "./output.js";

const AQUI = dirname(fileURLToPath(import.meta.url));

const AYUDA = t(
  `Uso: ascua <comando> [opciones]

  new <nombre> [-d postgres|mysql]      un proyecto nuevo: servidor, rutas y base de datos
                                        (--skip-database, sin base)
  server [opciones de vite]             el servidor de desarrollo (alias: s)
  routes                                las URLs del proyecto y su archivo

  g controller <Nombre> [acción...]     una carpeta de rutas, una página por acción
  g page <ruta>                         una página suelta: about, blog/archive
  g island <Nombre> [prop:tipo...]      un componente interactivo: lo único que manda JavaScript
  g component <Nombre> [prop:tipo...]   un componente de servidor, sin JavaScript
  g layout [carpeta]                    el marco de las páginas de una carpeta
  g middleware [carpeta]                lo que corre antes de cada ruta de una carpeta

  g scaffold <Modelo> [campo:tipo...]   tabla nueva y su CRUD: migración, consultas, formulario y rutas
  g scaffold <tabla>                    el CRUD de una tabla que ya está en las migraciones
  g model <Modelo> campo:tipo...        solo la migración (y el módulo de brasa)
  g migration <nombre>                  una migración vacía, con fecha
  g admin                               todas las tablas bajo /admin
  db:migrate                            aplica las migraciones pendientes (DATABASE_URL)

Props de islas y componentes: string number boolean date

Tipos de columna: string text integer bigint float decimal boolean date datetime time uuid json references
  title:string!          obligatorio (NOT NULL)
  sku:string:uniq        único; :index, con índice
  price:decimal{10,2}    precisión; name:string{80}, varchar(80)
  user:references        user_id, obligatorio, con clave foránea a users e índice
Cada tabla lleva id, created_at y updated_at.

Opciones:
  --config <ruta>   el brasa.json (por defecto, el del directorio actual)
  --force           reescribe los archivos que ya existan
  --skip-install    new: no instala las dependencias
  --skip-database   new: sin base de datos (se agrega después con -d)
  -h, --help        esta ayuda`,
  `Usage: ascua <command> [options]

  new <name> [-d postgres|mysql]        a new project: server, routes and database
                                        (--skip-database, without one)
  server [vite options]                 the development server (alias: s)
  routes                                the project's URLs and their files

  g controller <Name> [action...]       a folder of routes, one page per action
  g page <path>                         a single page: about, blog/archive
  g island <Name> [prop:type...]        an interactive component: the only thing that ships JavaScript
  g component <Name> [prop:type...]     a server component, no JavaScript
  g layout [folder]                     the frame around a folder's pages
  g middleware [folder]                 what runs before every route of a folder

  g scaffold <Model> [field:type...]    new table and its CRUD: migration, queries, form and routes
  g scaffold <table>                    the CRUD for a table already in the migrations
  g model <Model> field:type...         just the migration (and the brasa module)
  g migration <name>                    an empty, timestamped migration
  g admin                               every table under /admin
  db:migrate                            apply pending migrations (DATABASE_URL)

Island and component props: string number boolean date

Column types: string text integer bigint float decimal boolean date datetime time uuid json references
  title:string!          required (NOT NULL)
  sku:string:uniq        unique; :index, indexed
  price:decimal{10,2}    precision; name:string{80}, varchar(80)
  user:references        user_id, required, foreign key to users, indexed
Every table gets id, created_at and updated_at.

Options:
  --config <path>   the brasa.json (default: the one in the current directory)
  --force           overwrite files that already exist
  --skip-install    new: do not install the dependencies
  --skip-database   new: no database
  -h, --help        this help`,
);

/** `["g", "scaffold", "Post", "title:string", "--force"]` → comando, posicionales y opciones. */
export function leerArgumentos(argv) {
  const salida = { comando: [], config: "brasa.json", force: false, ayuda: false, database: "postgres", instalar: true, git: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") salida.ayuda = true;
    else if (a === "-v" || a === "--version") salida.comando.unshift("version");
    else if (a === "--force") salida.force = true;
    else if (a === "--skip-install") salida.instalar = false;
    else if (a === "--skip-database") salida.database = null;
    else if (a === "--skip-git") salida.git = false;
    else if (a === "-d" || a === "--database") salida.database = argv[++i];
    else if (a.startsWith("--database=")) salida.database = a.slice("--database=".length);
    else if (a === "--config") salida.config = argv[++i];
    else if (a.startsWith("--config=")) salida.config = a.slice("--config=".length);
    else if (a.startsWith("-")) throw new ScaffoldError(t(`opción desconocida: ${a}`, `unknown option: ${a}`));
    else salida.comando.push(a);
  }
  return salida;
}

/** El archivo de una migración nueva, con un sello mayor que los que ya hay. */
function archivoMigracion(p, nombre) {
  const existentes = existsSync(p.dirMigraciones) ? readdirSync(p.dirMigraciones) : [];
  return join(p.dirMigraciones, `${selloLibre(existentes)}_${nombre}.sql`);
}

/** `g model` y la mitad de `g scaffold`: la migración que crea la tabla. */
function pasoModelo(p, modelo, campos) {
  const tabla = nombreTabla(modelo);
  const { sql } = migracionCrear(tabla, leerCampos(campos), { mysql: p.mysql, tablas: p.salida.tables });
  return { tabla, paso: { grupo: "model", archivo: archivoMigracion(p, `create_${tabla}`), contenido: sql } };
}

const QUE = "controller, page, island, component, layout, middleware, scaffold, model, migration, admin";

/** Escribe los archivos de un generador sin base y lo cuenta como Rails. */
function escribirSimple(args, grupo, { archivos, rutas }) {
  const raiz = process.cwd();
  if (!existsSync(join(raiz, "src")) && !existsSync(join(raiz, "package.json"))) {
    throw new ScaffoldError(t("esto no parece un proyecto de Ascua: corre el comando en su raíz", "this does not look like an Ascua project: run the command at its root"));
  }
  const existentes = Object.keys(archivos).filter((f) => existsSync(join(raiz, f)));
  if (existentes.length && !args.force) {
    throw new ScaffoldError(t(`ya existen: ${existentes.join(", ")}. Usa --force para reescribirlos`, `already exist: ${existentes.join(", ")}. Use --force to overwrite them`));
  }
  decir("invoke", grupo);
  for (const [f, contenido] of Object.entries(archivos)) {
    mkdirSync(dirname(join(raiz, f)), { recursive: true });
    writeFileSync(join(raiz, f), contenido);
    decir(existentes.includes(f) ? "force" : "create", f, 1);
  }
  if (rutas.length) decir("route", rutas.join("  "), 1);
  return 0;
}

/**
 * Los pasos de una tabla en un proyecto MVC: consultas y modelo; con
 * `completo`, también la ruta, el controlador, las vistas y la grilla.
 */
async function pasosMvc(p, tabla, args, { completo }) {
  const { analizar, consultasSql, nombres, rejilla } = await import("./generate.js");
  const { archivosMvc, carpetaDe, conRuta } = await import("./mvc.js");
  const a = analizar(tabla, { mysql: p.mysql, tablas: p.salida.tables });
  const n = nombres(tabla);
  const enums = new Set(p.mysql ? [] : tabla.columns.filter((c) => c.kind === "enum").map((c) => c.sqlType));
  const r = archivosMvc(tabla, a, n, { enums, db: relative(p.raiz, p.out), pool: "src/pool.ts" });
  const abs = (f) => join(p.raiz, f);
  const nuevos = [];
  const pasos = [];
  const poner = (grupo, archivo, contenido, extra = {}) => {
    nuevos.push(archivo);
    pasos.push({ grupo, archivo, contenido, ...extra });
  };
  poner("model", join(p.dirConsultas, `${tabla.name}.sql`), consultasSql(tabla, a, n));
  const modelo = Object.keys(r.archivos).find((f) => f.startsWith("app/models/"));
  poner("model", abs(modelo), r.archivos[modelo]);
  if (completo) {
    const rutas = archivoDeRutas(p.raiz);
    const { fuente } = conRuta(readFileSync(rutas, "utf8"), r.ruta);
    pasos.push({ grupo: "resource_route", archivo: rutas, contenido: fuente, oculto: true, ruta: r.ruta });
    for (const [f, contenido] of Object.entries(r.archivos)) {
      if (f.startsWith("app/controllers/")) poner("scaffold_controller", abs(f), contenido);
      else if (f.startsWith("app/views/")) poner("views", abs(f), contenido);
    }
    if (a.conGrilla) {
      // La grilla es una ruta de src/routes: convive con las de config/routes.ts.
      const carpeta = carpetaDe(tabla);
      poner(
        "grid",
        join(p.raiz, "src", "routes", carpeta, "grid.ts"),
        rejilla(tabla, a, n, { db: "../../db.js", pool: "../../pool.js", resource: `../../../${modelo.replace(/\.ts$/, ".js")}`, grid: "../../resources/grid.js", base: r.base, enums }),
        { grilla: true },
      );
    }
  }
  const existentes = nuevos.filter((f) => existsSync(f));
  if (existentes.length && !args.force) {
    const lista = existentes.map((f) => relative(p.raiz, f)).join(", ");
    throw new ScaffoldError(t(`ya existen: ${lista}. Usa --force para reescribirlos`, `already exist: ${lista}. Use --force to overwrite them`));
  }
  return pasos;
}

async function generar(args, [tipo, nombre, ...campos]) {
  if (!tipo) throw new ScaffoldError(t(`falta qué generar: ${QUE}`, `what to generate is missing: ${QUE}`));
  const g = await import("./generators.js");
  if (tipo === "controller") {
    const rutas = archivoDeRutas(process.cwd());
    if (!rutas) return escribirSimple(args, "controller", g.controlador(nombre, campos));
    // MVC: el controlador, sus vistas y las rutas en config/routes.ts.
    const { conRuta } = await import("./mvc.js");
    const r = g.controladorMvc(nombre, campos);
    const vistas = Object.fromEntries(Object.entries(r.archivos).filter(([f]) => f.startsWith("app/views/")));
    const ctrl = Object.fromEntries(Object.entries(r.archivos).filter(([f]) => f.startsWith("app/controllers/")));
    escribirSimple(args, "controller", { archivos: ctrl, rutas: [] });
    let fuente = readFileSync(rutas, "utf8");
    for (const linea of r.lineas) fuente = conRuta(fuente, linea).fuente;
    writeFileSync(rutas, fuente);
    for (const linea of r.lineas) decir("route", linea, 1);
    escribirSimple(args, "views", { archivos: vistas, rutas: [] });
    return 0;
  }
  if (tipo === "page") return escribirSimple(args, "page", g.paginaSuelta(nombre));
  if (tipo === "island") return escribirSimple(args, "island", g.isla(nombre, campos));
  if (tipo === "component") return escribirSimple(args, "component", g.componente(nombre, campos));
  if (tipo === "layout") return escribirSimple(args, "layout", g.layout(nombre));
  if (tipo === "middleware") return escribirSimple(args, "middleware", g.middleware(nombre));
  if (tipo === "admin") {
    const p = await proyecto(args);
    return admin(p, { force: args.force });
  }
  if (!nombre) throw new ScaffoldError(t(`falta el nombre: ascua g ${tipo} <nombre>`, `the name is missing: ascua g ${tipo} <name>`));
  const p = await proyecto(args);

  if (tipo === "migration") {
    if (campos.length) throw new ScaffoldError(t("g migration no lleva campos: escribe el SQL en el archivo", "g migration takes no fields: write the SQL in the file"));
    const archivo = archivoMigracion(p, serpiente(nombre));
    aplicar(p, [{ grupo: "migration", archivo, contenido: `-- ${nombre}\n` }]);
    return 0;
  }

  const mvc = Boolean(archivoDeRutas(p.raiz));

  if (tipo === "model") {
    if (!campos.length) throw new ScaffoldError(t("g model necesita al menos un campo: ascua g model Post title:string", "g model needs at least one field: ascua g model Post title:string"));
    const modelo = pasoModelo(p, nombre, campos);
    const pasos = [modelo.paso];
    if (mvc) {
      // Como rails g model: la migración y el modelo (aquí, con sus consultas).
      p.salida = compilar(p, { migraciones: [modelo.paso] });
      pasos.push(...(await pasosMvc(p, p.salida.tables.find((x) => x.name === modelo.tabla), args, { completo: false })));
    }
    aplicar(p, pasos);
    terminar(p);
    return 0;
  }

  if (tipo === "scaffold") {
    let tabla;
    const pasos = [];
    if (campos.length) {
      const modelo = pasoModelo(p, nombre, campos);
      pasos.push(modelo.paso);
      // El esquema con la tabla nueva, todavía sin escribir.
      p.salida = compilar(p, { migraciones: [modelo.paso] });
      tabla = p.salida.tables.find((x) => x.name === modelo.tabla);
    } else {
      // Sin campos, de una tabla que ya existe: `posts`, `Post` o `post`.
      const candidatos = [nombre, nombreTabla(nombre)];
      tabla = p.salida.tables.find((x) => candidatos.includes(x.name)) ?? p.salida.tables.find((x) => candidatos.some((c) => c.toLowerCase() === x.name.toLowerCase()));
      if (!tabla) {
        const hay = p.salida.tables.filter((x) => !x.view).map((x) => x.name);
        throw new ScaffoldError(
          t(
            `no hay una tabla \`${nombreTabla(nombre)}\` en las migraciones (hay: ${hay.join(", ") || "ninguna"}). Para crearla, pasa los campos: ascua g scaffold ${nombre} title:string`,
            `there is no \`${nombreTabla(nombre)}\` table in the migrations (there are: ${hay.join(", ") || "none"}). To create it, pass the fields: ascua g scaffold ${nombre} title:string`,
          ),
        );
      }
    }
    if (mvc) pasos.push(...(await pasosMvc(p, tabla, args, { completo: true })));
    else pasos.push(...pasosDePlan(planTabla(p, tabla, { prefijo: "", force: args.force, reutilizar: false })));
    aplicar(p, pasos);
    terminar(p);
    return 0;
  }

  throw new ScaffoldError(t(`no sé generar «${tipo}»: ${QUE}`, `cannot generate "${tipo}": ${QUE}`));
}

/** `new`: el sitio, y cómo seguir. */
async function crearSitio(args, [dir, ...resto]) {
  if (resto.length) throw new ScaffoldError(t(`sobra: ${resto.join(" ")}`, `unexpected: ${resto.join(" ")}`));
  const { nuevo } = await import("./new.js");
  const dialecto = args.database === null ? null : args.database === "postgresql" ? "postgres" : args.database;
  const r = nuevo(dir, { dialecto, instalar: args.instalar, git: args.git });
  const exec = r.pm === "npm" ? "npx" : r.pm === "stil" ? "stil exec" : `${r.pm} exec`;
  console.log("");
  if (!r.instalado) console.log(t(`Falta instalar: cd ${dir} && ${r.pm} install`, `Still to install: cd ${dir} && ${r.pm} install`));
  console.log(t("Sigue:", "Next:"));
  console.log(`  cd ${dir}`);
  console.log(`  ${exec} ascua g controller Welcome index`);
  if (dialecto) {
    console.log(`  ${exec} ascua g scaffold Post title:string! body:text`);
    console.log(`  ${exec} ascua db:migrate`);
  }
  console.log(`  ${exec} ascua server`);
  console.log(`  ${exec} ascua routes`);
  if (dialecto) console.log(t(`La base es la de .env (${dialecto === "mysql" ? "MySQL" : "Postgres"}); créala si no existe.`, `The database is the one in .env (${dialecto === "mysql" ? "MySQL" : "Postgres"}); create it if it does not exist.`));
  return r.instalado || !args.instalar ? 0 : 1;
}

/** `routes`: como `rails routes`, las de config/routes.ts y las páginas de src/routes. */
async function listarRutas() {
  const raiz = process.cwd();
  const filas = [];
  const rutas = archivoDeRutas(raiz);
  if (rutas) {
    let vite;
    try {
      vite = await import(pathToFileURL(createRequire(join(raiz, "package.json")).resolve("vite")).href);
    } catch {
      throw new ScaffoldError(t("no encuentro Vite en node_modules: instala las dependencias", "Vite is not in node_modules: install the dependencies"));
    }
    const { module } = await vite.runnerImport(rutas, { root: raiz, configFile: false, logLevel: "error" });
    for (const e of module.default ?? []) {
      const accion = e.verb === "POST" && e.name && e.name !== "default" ? `${e.path}?/${e.name}` : e.path;
      filas.push([e.verb, accion, `${e.controller}#${e.action}`]);
    }
  }
  const dir = join(raiz, "src", "routes");
  if (existsSync(dir)) {
    const { rutasDe } = await import("./generators.js");
    const archivos = readdirSync(dir, { recursive: true }).map((f) => String(f).replace(/\\/g, "/"));
    for (const r of rutasDe(archivos)) filas.push(["GET", r.ruta, `src/routes/${r.archivo}`]);
  }
  if (filas.length === 0) throw new ScaffoldError(t("no hay rutas: ni config/routes.ts ni src/routes", "no routes: neither config/routes.ts nor src/routes"));
  const ancho = [4, 11, 0].map((min, i) => Math.max(min, ...filas.map((f) => f[i].length)));
  const linea = (f) => `${f[0].padEnd(ancho[0])}  ${f[1].padEnd(ancho[1])}  ${f[2]}`;
  console.log(linea(["Verb", "URI Pattern", "Controller#Action"]));
  for (const f of filas) console.log(linea(f));
  return 0;
}

/** `server`: el Vite del proyecto, con el arranque contado como en Rails. */
async function servidor(resto) {
  const raiz = process.cwd();
  let vite;
  try {
    vite = await import(pathToFileURL(createRequire(join(raiz, "package.json")).resolve("vite")).href);
  } catch {
    throw new ScaffoldError(t("no encuentro Vite en node_modules: instala las dependencias", "Vite is not in node_modules: install the dependencies"));
  }
  const opciones = {};
  for (let i = 0; i < resto.length; i++) {
    const a = resto[i];
    if (a === "-p" || a === "--port") opciones.port = Number(resto[++i]);
    else if (a.startsWith("--port=")) opciones.port = Number(a.slice(7));
    else if (a === "-b" || a === "--host" || a === "--binding") opciones.host = resto[i + 1] && !resto[i + 1].startsWith("-") ? resto[++i] : true;
    else throw new ScaffoldError(t(`opción de server desconocida: ${a} (hay -p, -b)`, `unknown server option: ${a} (there are -p, -b)`));
  }
  const version = (() => {
    try {
      return JSON.parse(readFileSync(join(raiz, "node_modules", "ascua", "package.json"), "utf8")).version;
    } catch {
      return "";
    }
  })();
  console.log("=> Booting Ascua");
  console.log(`=> Ascua ${version} application starting in development`);
  const server = await vite.createServer({ root: raiz, clearScreen: false, logLevel: "warn", server: { port: opciones.port ?? 3000, host: opciones.host } });
  await server.listen();
  const url = server.resolvedUrls?.local?.[0] ?? `http://localhost:${server.config.server.port}/`;
  console.log(`=> Listening on ${url}`);
  console.log("Use Ctrl-C to stop");
  await new Promise(() => {});
}

/** `db:migrate`: regenera el módulo y aplica lo pendiente con su `migrate()`. */
async function migrar(args) {
  const [mayor, menor] = process.versions.node.split(".").map(Number);
  if (mayor < 22 || (mayor === 22 && menor < 6)) {
    throw new ScaffoldError(t(`db:migrate necesita Node 22.6 o posterior (este es ${process.versions.node})`, `db:migrate needs Node 22.6 or later (this is ${process.versions.node})`));
  }
  const p = await proyecto(args);
  const generado = spawnSync(process.execPath, [p.brasa.bin, "generate", "--config", p.rutaConfig], { cwd: p.raiz, encoding: "utf8" });
  if (generado.status !== 0) {
    process.stderr.write(generado.stderr ?? "");
    throw new ScaffoldError(t("brasa no pudo generar el módulo (arriba, el error)", "brasa could not generate the module (the error is above)"));
  }
  const banderas = ["--experimental-strip-types", "--disable-warning=ExperimentalWarning"];
  // Como Vite en desarrollo: DATABASE_URL puede venir de .env.
  const env = join(p.raiz, ".env");
  if (existsSync(env) && !process.env.DATABASE_URL) banderas.push(`--env-file=${env}`);
  const r = spawnSync(process.execPath, [...banderas, join(AQUI, "migrate-runner.js"), p.out, p.config.dialect, p.raiz], { cwd: p.raiz, stdio: "inherit" });
  return r.status ?? 1;
}

export async function main(argv = process.argv.slice(2)) {
  // Lo de detrás de `server` es de Vite (--port, --host): no se interpreta aquí.
  if (argv[0] === "server" || argv[0] === "s") return servidor(argv.slice(1));
  const args = leerArgumentos(argv);
  const [comando, ...resto] = args.comando;
  if (args.ayuda || !comando) {
    console.log(AYUDA);
    return args.ayuda ? 0 : 1;
  }
  if (comando === "new") return crearSitio(args, resto);
  if (comando === "g" || comando === "generate") return generar(args, resto);
  if (comando === "db:migrate") return migrar(args);
  if (comando === "routes") return listarRutas();
  if (comando === "version") {
    console.log(JSON.parse(readFileSync(join(AQUI, "package.json"), "utf8")).version);
    return 0;
  }
  throw new ScaffoldError(t(`comando desconocido: ${comando}. Mira ascua --help`, `unknown command: ${comando}. See ascua --help`));
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().then(
    (codigo) => process.exit(codigo),
    (error) => {
      if (error instanceof ScaffoldError) {
        console.error(`ascua: ${error.message}`);
        process.exit(1);
      }
      throw error;
    },
  );
}
