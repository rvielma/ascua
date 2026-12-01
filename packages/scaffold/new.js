/**
 * `ascua new blog`: un sitio de Ascua con servidor y base de datos, listo para
 * `ascua g scaffold`. La plantilla es la de create-ascua (`--template server`);
 * encima van brasa.json, db/, .env y las dependencias de la base.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// create-ascua no declara `main`: la ruta entera evita el aviso DEP0151 de Node.
import { crear } from "create-ascua/index.js";

import { ScaffoldError, t } from "./generate.js";
import { decir } from "./output.js";

const AQUI = dirname(fileURLToPath(import.meta.url));

/** Rangos que aceptan versiones con más de una semana: la política de edad de stil no los bloquea. */
const DEPENDENCIAS = {
  postgres: { dependencies: { pg: "^8.13.0" }, devDependencies: { "@types/pg": "^8.11.0" } },
  mysql: { dependencies: { mysql2: "^3.11.0" }, devDependencies: {} },
};

/** Las versiones de los paquetes vecinos, cuando esto corre dentro del repositorio. */
export function versionesDelRepositorio() {
  const de = (carpeta) => JSON.parse(readFileSync(join(AQUI, "..", carpeta, "package.json"), "utf8")).version;
  return { ascua: de("runtime"), "vite-plugin-ascua": de("vite-plugin") };
}

/**
 * Las de `versions.json`, que se escribe al publicar; en el repositorio, las
 * vecinas. No se usan las de create-ascua: su `versions.json` es el de cuando
 * se publicó, y puede ir atrasado.
 */
function versionesAscua() {
  const archivo = join(AQUI, "versions.json");
  return existsSync(archivo) ? JSON.parse(readFileSync(archivo, "utf8")) : versionesDelRepositorio();
}

/** El gestor que corrió esto, por `npm_config_user_agent`; stil si no se sabe. */
export function gestor(agente = process.env.npm_config_user_agent ?? "") {
  const nombre = /^(\w+)\//.exec(agente)?.[1];
  return ["npm", "pnpm", "yarn", "bun", "stil"].includes(nombre) ? nombre : "stil";
}

/** `blog` → `postgres://localhost/blog_development`, como `rails new`. */
export function urlDesarrollo(nombre, dialecto) {
  const base = `${nombre.replace(/[^a-z0-9_]/gi, "_")}_development`;
  return dialecto === "mysql" ? `mysql://root@127.0.0.1:3306/${base}` : `postgres://localhost/${base}`;
}

/** Los archivos propios de la base, sobre el sitio que deja create-ascua. */
export function archivosBase(nombre, dialecto) {
  return {
    "brasa.json": `${JSON.stringify({ dialect: dialecto, migrations: "db/migrations", queries: "db/queries", out: "src/db.ts", migrate: true }, null, 2)}\n`,
    "db/migrations/.keep": "",
    "db/queries/.keep": "",
    ".env": `# Local only: not committed. Production sets DATABASE_URL itself.\nDATABASE_URL=${urlDesarrollo(nombre, dialecto)}\n`,
  };
}

/** El package.json de create-ascua con lo de la base. */
export function conBase(paquete, dialecto, versionPropia, versiones = versionesAscua()) {
  const extra = DEPENDENCIAS[dialecto];
  return {
    ...paquete,
    dependencies: { ...paquete.dependencies, ascua: `^${versiones.ascua}`, ...extra.dependencies },
    devDependencies: {
      ...paquete.devDependencies,
      "vite-plugin-ascua": `^${versiones["vite-plugin-ascua"]}`,
      ...extra.devDependencies,
      "@types/node": "^24.0.0",
      "ascua-scaffold": `^${versionPropia}`,
      "brasa-sql": "^0.2.0",
    },
  };
}

export function nuevo(dir, { dialecto = "postgres", instalar = true } = {}) {
  if (!dir) throw new ScaffoldError(t("falta el directorio: ascua new <nombre>", "the directory is missing: ascua new <name>"));
  if (!DEPENDENCIAS[dialecto]) throw new ScaffoldError(t(`la base es postgres o mysql, no «${dialecto}»`, `database must be postgres or mysql, not "${dialecto}"`));
  const destino = resolve(dir);
  const nombre = basename(destino).toLowerCase().replace(/[^a-z0-9-~._]/g, "-");

  let escritos;
  try {
    escritos = crear(destino, "server");
  } catch (error) {
    throw new ScaffoldError(error.message);
  }
  const extra = archivosBase(nombre, dialecto);
  for (const [archivo, contenido] of Object.entries(extra)) {
    mkdirSync(dirname(join(destino, archivo)), { recursive: true });
    writeFileSync(join(destino, archivo), contenido);
  }
  const rutaPaquete = join(destino, "package.json");
  const version = JSON.parse(readFileSync(join(AQUI, "package.json"), "utf8")).version;
  writeFileSync(rutaPaquete, `${JSON.stringify(conBase(JSON.parse(readFileSync(rutaPaquete, "utf8")), dialecto, version), null, 2)}\n`);
  // El .env no se versiona.
  const ignorar = join(destino, ".gitignore");
  if (existsSync(ignorar)) writeFileSync(ignorar, `${readFileSync(ignorar, "utf8").trimEnd()}\n.env\n`);

  // `crear` devuelve también las carpetas: se cuentan solo los archivos.
  const todos = [...new Set([...escritos, ...Object.keys(extra)])].filter((f) => statSync(join(destino, f)).isFile()).sort();
  const visible = relative(process.cwd(), destino) || ".";
  for (const f of todos) decir("create", join(visible, f));

  const pm = gestor();
  if (!instalar) return { destino, pm, instalado: false };
  decir("run", `${pm} install ${t("desde", "from")} "${visible}"`);
  const r = spawnSync(pm, ["install"], { cwd: destino, stdio: "inherit" });
  return { destino, pm, instalado: r.status === 0 };
}
