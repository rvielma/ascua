#!/usr/bin/env node
/**
 * `ascua`: los generadores y la base, como en Rails.
 *
 *   ascua new blog [-d mysql]
 *   ascua g scaffold Post title:string! body:text published:boolean user:references
 *   ascua g model User name:string! email:string:uniq
 *   ascua g migration add_slug_to_posts
 *   ascua g scaffold posts          (de una tabla que ya existe)
 *   ascua g admin
 *   ascua db:migrate
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { ScaffoldError, t } from "./generate.js";
import { admin, aplicar, compilar, pasosDePlan, planTabla, proyecto, terminar } from "./index.js";
import { leerCampos, migracionCrear, nombreTabla, selloLibre, serpiente } from "./migration.js";

const AQUI = dirname(fileURLToPath(import.meta.url));

const AYUDA = t(
  `Uso: ascua <comando> [opciones]

  new <nombre> [-d postgres|mysql]      un sitio nuevo con servidor y base de datos
  g scaffold <Modelo> [campo:tipo...]   tabla nueva y su CRUD: migración, consultas, formulario y rutas
  g scaffold <tabla>                    el CRUD de una tabla que ya está en las migraciones
  g model <Modelo> campo:tipo...        solo la migración (y el módulo de brasa)
  g migration <nombre>                  una migración vacía, con fecha
  g admin                               todas las tablas bajo /admin
  db:migrate                            aplica las migraciones pendientes (DATABASE_URL)

Tipos: string text integer bigint float decimal boolean date datetime time uuid json references
  title:string!          obligatorio (NOT NULL)
  sku:string:uniq        único; :index, con índice
  price:decimal{10,2}    precisión; name:string{80}, varchar(80)
  user:references        user_id, obligatorio, con clave foránea a users e índice
Cada tabla lleva id, created_at y updated_at.

Opciones:
  --config <ruta>   el brasa.json (por defecto, el del directorio actual)
  --force           reescribe los archivos que ya existan
  --skip-install    new: no instala las dependencias
  -h, --help        esta ayuda`,
  `Usage: ascua <command> [options]

  new <name> [-d postgres|mysql]        a new site with a server and a database
  g scaffold <Model> [field:type...]    new table and its CRUD: migration, queries, form and routes
  g scaffold <table>                    the CRUD for a table already in the migrations
  g model <Model> field:type...         just the migration (and the brasa module)
  g migration <name>                    an empty, timestamped migration
  g admin                               every table under /admin
  db:migrate                            apply pending migrations (DATABASE_URL)

Types: string text integer bigint float decimal boolean date datetime time uuid json references
  title:string!          required (NOT NULL)
  sku:string:uniq        unique; :index, indexed
  price:decimal{10,2}    precision; name:string{80}, varchar(80)
  user:references        user_id, required, foreign key to users, indexed
Every table gets id, created_at and updated_at.

Options:
  --config <path>   the brasa.json (default: the one in the current directory)
  --force           overwrite files that already exist
  --skip-install    new: do not install the dependencies
  -h, --help        this help`,
);

/** `["g", "scaffold", "Post", "title:string", "--force"]` → comando, posicionales y opciones. */
export function leerArgumentos(argv) {
  const salida = { comando: [], config: "brasa.json", force: false, ayuda: false, database: "postgres", instalar: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") salida.ayuda = true;
    else if (a === "-v" || a === "--version") salida.comando.unshift("version");
    else if (a === "--force") salida.force = true;
    else if (a === "--skip-install") salida.instalar = false;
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

async function generar(args, [tipo, nombre, ...campos]) {
  if (!tipo) throw new ScaffoldError(t("falta qué generar: scaffold, model, migration o admin", "what to generate is missing: scaffold, model, migration or admin"));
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

  if (tipo === "model") {
    if (!campos.length) throw new ScaffoldError(t("g model necesita al menos un campo: ascua g model Post title:string", "g model needs at least one field: ascua g model Post title:string"));
    const { paso } = pasoModelo(p, nombre, campos);
    aplicar(p, [paso]);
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
    const plan = planTabla(p, tabla, { prefijo: "", force: args.force, reutilizar: false });
    pasos.push(...pasosDePlan(plan));
    aplicar(p, pasos);
    terminar(p);
    return 0;
  }

  throw new ScaffoldError(t(`no sé generar «${tipo}»: scaffold, model, migration o admin`, `cannot generate "${tipo}": scaffold, model, migration or admin`));
}

/** `new`: el sitio, y cómo seguir. */
async function crearSitio(args, [dir, ...resto]) {
  if (resto.length) throw new ScaffoldError(t(`sobra: ${resto.join(" ")}`, `unexpected: ${resto.join(" ")}`));
  const { nuevo } = await import("./new.js");
  const r = nuevo(dir, { dialecto: args.database === "postgresql" ? "postgres" : args.database, instalar: args.instalar });
  const exec = r.pm === "npm" ? "npx" : r.pm === "stil" ? "stil exec" : `${r.pm} exec`;
  const correr = r.pm === "npm" ? "npm run" : `${r.pm} run`;
  console.log("");
  if (!r.instalado) console.log(t(`Falta instalar: cd ${dir} && ${r.pm} install`, `Still to install: cd ${dir} && ${r.pm} install`));
  console.log(t("Sigue:", "Next:"));
  console.log(`  cd ${dir}`);
  console.log(`  ${exec} ascua g scaffold Post title:string! body:text`);
  console.log(`  ${exec} ascua db:migrate`);
  console.log(`  ${correr} dev`);
  console.log(t(`La base es la de .env (${args.database === "mysql" ? "MySQL" : "Postgres"}); créala si no existe.`, `The database is the one in .env (${args.database === "mysql" ? "MySQL" : "Postgres"}); create it if it does not exist.`));
  return r.instalado || !args.instalar ? 0 : 1;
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
  const args = leerArgumentos(argv);
  const [comando, ...resto] = args.comando;
  if (args.ayuda || !comando) {
    console.log(AYUDA);
    return args.ayuda ? 0 : 1;
  }
  if (comando === "new") return crearSitio(args, resto);
  if (comando === "g" || comando === "generate") return generar(args, resto);
  if (comando === "db:migrate") return migrar(args);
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
