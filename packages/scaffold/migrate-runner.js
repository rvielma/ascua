/**
 * `ascua db:migrate`, del lado que habla con la base. Corre en un Node con
 * `--experimental-strip-types` para importar el módulo que genera brasa
 * (`src/db.ts`) y usar su mismo `migrate()`: el protocolo —la tabla
 * `brasa_migrations`, los hashes, el candado en MySQL— es uno solo. Lo que
 * se agrega es contarlo como `rails db:migrate`, envolviendo la conexión.
 *
 *   node --experimental-strip-types migrate-runner.js <db.ts> <postgres|mysql> <raíz>
 */

import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { partesMigracion, resumenSentencia, sentenciasDe } from "./migration.js";
import { t } from "./generate.js";

const [modulo, dialecto, raiz] = process.argv.slice(2);
const mysql = dialecto === "mysql";

const segundos = (ms) => `${(ms / 1000).toFixed(4)}s`;
const linea = (texto) => console.log(`${texto} ${"=".repeat(Math.max(3, 78 - texto.length))}`);
const titulo = (archivo) => {
  const { version, nombre } = partesMigracion(archivo);
  return version ? `== ${version} ${nombre}` : `== ${nombre}`;
};

function cargarDriver() {
  const require = createRequire(join(raiz, "package.json"));
  const nombre = mysql ? "mysql2/promise" : "pg";
  try {
    return require(nombre);
  } catch {
    const paquete = mysql ? "mysql2" : "pg";
    throw new Error(t(`falta ${paquete} en el proyecto: stil add ${paquete}`, `${paquete} is missing from the project: npm i ${paquete}`));
  }
}

/** Postgres: cada migración llega como una sola consulta, la fila primero. */
function envolverPg(pool) {
  return {
    async query(texto, valores) {
      const m = /^INSERT INTO brasa_migrations \(name, hash\) VALUES \('((?:[^']|'')*)', '[0-9a-f]+'\);\n/.exec(texto);
      if (!m) return pool.query(texto, valores);
      const nombre = m[1].replace(/''/g, "'");
      linea(`${titulo(nombre)}: ${t("migrando", "migrating")}`);
      for (const s of sentenciasDe(texto.slice(m[0].length))) console.log(`-- ${resumenSentencia(s)}`);
      const inicio = performance.now();
      const r = await pool.query(texto, valores);
      const ms = performance.now() - inicio;
      console.log(`   -> ${segundos(ms)}`);
      linea(`${titulo(nombre)}: ${t("migrada", "migrated")} (${segundos(ms)})`);
      console.log("");
      return r;
    },
  };
}

/** MySQL: sentencia por sentencia en una conexión, y la fila al final. */
function envolverMysql(pool, migraciones) {
  const deSentencia = new Map();
  for (const m of migraciones) m.statements.forEach((s, i) => deSentencia.has(s) || deSentencia.set(s, { m, i }));
  return {
    async getConnection() {
      const conn = await pool.getConnection();
      let inicio = 0;
      return {
        release: () => conn.release(),
        async query(texto, valores) {
          const de = deSentencia.get(texto);
          if (!de) return conn.query(texto, valores);
          if (de.i === 0) {
            linea(`${titulo(de.m.name)}: ${t("migrando", "migrating")}`);
            inicio = performance.now();
          }
          console.log(`-- ${resumenSentencia(texto)}`);
          const antes = performance.now();
          const r = await conn.query(texto, valores);
          console.log(`   -> ${segundos(performance.now() - antes)}`);
          return r;
        },
        async execute(texto, valores) {
          const r = await conn.execute(texto, valores);
          if (texto.startsWith("INSERT INTO brasa_migrations")) {
            linea(`${titulo(valores[0])}: ${t("migrada", "migrated")} (${segundos(performance.now() - inicio)})`);
            console.log("");
          }
          return r;
        },
      };
    },
  };
}

async function main() {
  const db = await import(pathToFileURL(modulo).href);
  if (typeof db.migrate !== "function") {
    throw new Error(t('el módulo de brasa no trae migrate(): pon "migrate": true en brasa.json', 'the brasa module has no migrate(): set "migrate": true in brasa.json'));
  }
  const driver = cargarDriver();
  const url = process.env.DATABASE_URL;
  if (mysql) {
    const pool = (driver.default ?? driver).createPool(url ?? "mysql://root@127.0.0.1/app");
    try {
      const hechas = await db.migrate(envolverMysql(pool, db.migrations));
      if (hechas.length === 0) console.log(t("Nada que migrar.", "Nothing to migrate."));
    } finally {
      await pool.end();
    }
  } else {
    const pg = driver.default ?? driver;
    const pool = new pg.Pool({ connectionString: url });
    try {
      const hechas = await db.migrate(envolverPg(pool));
      if (hechas.length === 0) console.log(t("Nada que migrar.", "Nothing to migrate."));
    } finally {
      await pool.end();
    }
  }
}

main().catch((error) => {
  console.error(`ascua db:migrate: ${error.message}`);
  process.exit(1);
});
