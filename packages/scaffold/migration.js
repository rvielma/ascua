/**
 * De `Post title:string body:text user:references` a una migración de SQL con
 * fecha, como `rails g model`. Lógica pura: sin disco ni base.
 */

import { pascal, ScaffoldError, singular, t } from "./generate.js";

/** `BlogPost` → `blog_post`; `blog-post` → `blog_post`. */
export function serpiente(n) {
  return n
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
}

/** Plural en inglés, lo justo para nombres de tablas: post → posts, category → categories. */
export function plural(n) {
  if (/[^aeiou]y$/i.test(n)) return n.slice(0, -1) + "ies";
  if (/(s|x|z|ch|sh)$/i.test(n)) return n + "es";
  return n + "s";
}

/** `Post` y `posts` dan `posts`; `BlogPost`, `blog_posts`. */
export function nombreTabla(modelo) {
  const s = serpiente(modelo);
  if (!s) throw new ScaffoldError(t("falta el nombre del modelo", "the model name is missing"));
  const partes = s.split("_");
  const ultima = partes.pop();
  // Ya en plural (`posts`): se deja. `singular` no toca lo que no termina en s.
  const enPlural = singular(ultima) !== ultima ? ultima : plural(ultima);
  return [...partes, enPlural].join("_");
}

/** Los tipos que se aceptan en `nombre:tipo`, con sus sinónimos de Rails. */
const TIPOS = {
  string: "string",
  text: "text",
  integer: "integer",
  int: "integer",
  bigint: "bigint",
  float: "float",
  decimal: "decimal",
  numeric: "decimal",
  boolean: "boolean",
  bool: "boolean",
  date: "date",
  datetime: "datetime",
  timestamp: "datetime",
  time: "time",
  uuid: "uuid",
  json: "json",
  references: "references",
  belongs_to: "references",
};

const IDENT = /^[a-z_][a-z0-9_]*$/;

/**
 * `["title:string!", "price:decimal{10,2}", "sku:string:uniq", "user:references"]`
 * → la lista de campos. Lanza `ScaffoldError` con lo que está mal escrito.
 */
export function leerCampos(args) {
  const campos = [];
  for (const arg of args) {
    const [nombreCrudo, tipoCrudo = "string", ...mods] = arg.split(":");
    const nombre = serpiente(nombreCrudo);
    if (!IDENT.test(nombre)) throw new ScaffoldError(t(`nombre de campo inválido: ${arg}`, `invalid field name: ${arg}`));
    const m = /^([a-z_]+)(?:\{(\d+)(?:,(\d+))?\})?(!)?$/i.exec(tipoCrudo);
    const tipo = m && TIPOS[m[1].toLowerCase()];
    if (!tipo && /^(decimal|numeric|string)\d+$/i.test(tipoCrudo)) {
      // zsh y bash expanden `decimal{8,2}` a `decimal8 decimal2`.
      throw new ScaffoldError(t(`la terminal expandió las llaves de ${arg}: ponlo entre comillas, '${nombreCrudo}:${tipoCrudo.replace(/\d+$/, "")}{…}'`, `the shell expanded the braces in ${arg}: quote it, '${nombreCrudo}:${tipoCrudo.replace(/\d+$/, "")}{…}'`));
    }
    if (!tipo) {
      throw new ScaffoldError(
        t(`tipo desconocido en ${arg}. Hay: ${Object.keys(TIPOS).join(", ")}`, `unknown type in ${arg}. Known: ${Object.keys(TIPOS).join(", ")}`),
      );
    }
    const campo = { nombre, tipo, requerido: Boolean(m[4]), unico: false, indice: false, largo: undefined, escala: undefined };
    if (m[2] !== undefined) {
      if (tipo !== "string" && tipo !== "decimal") throw new ScaffoldError(t(`${tipo} no lleva {…}: ${arg}`, `${tipo} takes no {…}: ${arg}`));
      campo.largo = Number(m[2]);
      if (m[3] !== undefined) campo.escala = Number(m[3]);
    }
    for (const mod of mods) {
      if (mod === "uniq" || mod === "unique") campo.unico = true;
      else if (mod === "index") campo.indice = true;
      else throw new ScaffoldError(t(`modificador desconocido en ${arg}: usa uniq o index`, `unknown modifier in ${arg}: use uniq or index`));
    }
    if (tipo === "references") {
      campo.columna = `${nombre}_id`;
      campo.destino = nombreTabla(nombre);
      // Como en Rails: la referencia es obligatoria y lleva índice (en MySQL
      // lo crea la clave foránea; ver `migracionCrear`).
      campo.requerido = true;
      campo.indice = !campo.unico;
    } else {
      campo.columna = nombre;
    }
    if (["id", "created_at", "updated_at"].includes(campo.columna)) {
      throw new ScaffoldError(t(`${campo.columna} lo pone la migración: quítalo de la lista`, `${campo.columna} is added by the migration: drop it from the list`));
    }
    if (campos.some((c) => c.columna === campo.columna)) throw new ScaffoldError(t(`${campo.columna} está repetido`, `${campo.columna} is repeated`));
    campos.push(campo);
  }
  return campos;
}

/** El tipo de SQL de un campo que no es referencia. */
function tipoSql(c, mysql) {
  switch (c.tipo) {
    case "string":
      return mysql || c.largo ? `varchar(${c.largo ?? 255})` : "text";
    case "text":
      return "text";
    case "integer":
      return mysql ? "int" : "integer";
    case "bigint":
      return "bigint";
    case "float":
      return mysql ? "double" : "double precision";
    case "decimal":
      return `${mysql ? "decimal" : "numeric"}(${c.largo ?? 10}, ${c.escala ?? 2})`;
    case "boolean":
      return "boolean";
    case "date":
      return "date";
    case "datetime":
      return mysql ? "datetime" : "timestamptz";
    case "time":
      return "time";
    case "uuid":
      return mysql ? "char(36)" : "uuid";
    case "json":
      return mysql ? "json" : "jsonb";
  }
  throw new Error(`tipo sin SQL: ${c.tipo}`);
}

/** El tipo de la columna que apunta a la clave de otra tabla: un serial se guarda como entero. */
function tipoReferencia(clave, mysql) {
  // brasa describe los tipos con los nombres de Postgres (int4, int8) en los
  // dos dialectos; MySQL necesita los suyos.
  const s = clave.sqlType.toLowerCase().replace(/\s*auto_increment\s*/g, "");
  const enteros = { int8: "bigint", bigserial: "bigint", bigint: "bigint", int4: mysql ? "int" : "integer", serial: mysql ? "int" : "integer", integer: mysql ? "int" : "integer", int: mysql ? "int" : "integer", int2: "smallint", smallserial: "smallint", smallint: "smallint" };
  if (enteros[s]) return enteros[s];
  if (s === "uuid" && mysql) return "char(36)";
  return s;
}

/**
 * La migración que crea la tabla. `tablas` es lo que brasa describe del
 * esquema actual: de ahí salen las claves a las que apuntan las referencias.
 * Devuelve el SQL y las sentencias, para la salida de la CLI.
 */
export function migracionCrear(tabla, campos, { mysql, tablas = [] }) {
  if (tablas.some((x) => x.name === tabla)) {
    throw new ScaffoldError(t(`la tabla ${tabla} ya existe en las migraciones`, `table ${tabla} already exists in the migrations`));
  }
  const lineas = [mysql ? "id int AUTO_INCREMENT PRIMARY KEY" : "id serial PRIMARY KEY"];
  const despues = [];
  for (const c of campos) {
    if (c.tipo === "references") {
      const destino = tablas.find((x) => x.name === c.destino);
      if (!destino) {
        throw new ScaffoldError(
          t(
            `${c.nombre}:references apunta a ${c.destino}, que no existe. Créala antes: ascua g model ${pascal(c.nombre)} name:string`,
            `${c.nombre}:references points to ${c.destino}, which does not exist. Create it first: ascua g model ${pascal(c.nombre)} name:string`,
          ),
        );
      }
      if (destino.primaryKey.length !== 1) {
        throw new ScaffoldError(t(`${c.destino} tiene clave compuesta: escribe la referencia a mano`, `${c.destino} has a composite key: write the reference by hand`));
      }
      const pk = destino.primaryKey[0];
      const clave = destino.columns.find((x) => x.name === pk);
      const unico = c.unico ? " UNIQUE" : "";
      if (mysql) {
        lineas.push(`${c.columna} ${tipoReferencia(clave, true)} NOT NULL${unico}`);
        despues.push(`FOREIGN KEY (${c.columna}) REFERENCES ${c.destino} (${pk})`);
      } else {
        lineas.push(`${c.columna} ${tipoReferencia(clave, false)} NOT NULL${unico} REFERENCES ${c.destino} (${pk})`);
      }
    } else if (c.tipo === "boolean") {
      // Una casilla sin marcar es false, no NULL.
      lineas.push(`${c.columna} boolean NOT NULL DEFAULT false`);
    } else {
      lineas.push(`${c.columna} ${tipoSql(c, mysql)}${c.requerido ? " NOT NULL" : ""}${c.unico ? " UNIQUE" : ""}`);
    }
  }
  if (mysql) {
    lineas.push("created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP");
    lineas.push("updated_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP");
  } else {
    lineas.push("created_at timestamptz NOT NULL DEFAULT now()");
    lineas.push("updated_at timestamptz NOT NULL DEFAULT now()");
  }
  lineas.push(...despues);

  const sentencias = [`CREATE TABLE ${tabla} (\n  ${lineas.join(",\n  ")}\n);`];
  for (const c of campos.filter((x) => x.indice && !x.unico && !(mysql && x.tipo === "references"))) {
    sentencias.push(`CREATE INDEX ${tabla}_${c.columna}_index ON ${tabla} (${c.columna});`);
  }
  return { sql: `-- Generated by ascua g model. Yours to edit until it is applied.\n\n${sentencias.join("\n\n")}\n`, sentencias };
}

/** `20261201154500`, en UTC como en Rails. */
export function sello(fecha = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${fecha.getUTCFullYear()}${p(fecha.getUTCMonth() + 1)}${p(fecha.getUTCDate())}${p(fecha.getUTCHours())}${p(fecha.getUTCMinutes())}${p(fecha.getUTCSeconds())}`;
}

/**
 * Un sello mayor que el de toda migración existente, para que dos `g` en el
 * mismo segundo no choquen ni queden desordenadas.
 */
export function selloLibre(existentes, fecha = new Date()) {
  let s = sello(fecha);
  const usados = existentes.map((n) => /^(\d{14})_/.exec(n)?.[1]).filter(Boolean).sort();
  const ultimo = usados.at(-1);
  if (ultimo && ultimo >= s) s = String(BigInt(ultimo) + 1n);
  return s;
}

/** `20261201154500_create_posts.sql` → `{ version: "20261201154500", nombre: "create_posts" }`. */
export function partesMigracion(archivo) {
  const base = archivo.replace(/^.*[\\/]/, "").replace(/\.sql$/, "");
  const m = /^(\d+)_(.+)$/.exec(base);
  return m ? { version: m[1], nombre: m[2] } : { version: "", nombre: base };
}

/**
 * `CREATE TABLE posts (…)` → `create_table(posts)`, como lo cuenta
 * `rails db:migrate`. Lo que no reconoce, su primera línea recortada.
 */
export function resumenSentencia(sql) {
  const s = sql.replace(/--.*$/gm, "").trim();
  const n = String.raw`["\x60]?([\w.]+)["\x60]?`;
  const reglas = [
    [new RegExp(String.raw`^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?${n}`, "i"), "create_table"],
    [new RegExp(String.raw`^CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?[\w."\x60]+\s+ON\s+${n}\s*\(([^)]*)\)`, "i"), "add_index"],
    [new RegExp(String.raw`^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?${n}`, "i"), "change_table"],
    [new RegExp(String.raw`^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?${n}`, "i"), "drop_table"],
    [new RegExp(String.raw`^CREATE\s+TYPE\s+${n}`, "i"), "create_type"],
    [new RegExp(String.raw`^CREATE\s+(?:OR\s+REPLACE\s+)?VIEW\s+${n}`, "i"), "create_view"],
  ];
  for (const [re, verbo] of reglas) {
    const m = re.exec(s);
    if (m) return m[2] === undefined ? `${verbo}(${m[1]})` : `${verbo}(${m[1]}, ${m[2].replace(/["\x60\s]/g, "")})`;
  }
  const linea = s.split("\n")[0];
  return linea.length > 60 ? `${linea.slice(0, 57)}...` : linea;
}

/** Las sentencias de un SQL de varias, separadas por `;` fuera de comillas y de `$$`. */
export function sentenciasDe(sql) {
  const salida = [];
  let actual = "";
  let comilla = null;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (comilla === "$$") {
      if (sql.startsWith("$$", i)) {
        actual += "$$";
        i++;
        comilla = null;
      } else actual += ch;
      continue;
    }
    if (comilla) {
      actual += ch;
      if (ch === comilla) comilla = null;
      continue;
    }
    if (ch === "-" && sql[i + 1] === "-") {
      const fin = sql.indexOf("\n", i);
      i = fin < 0 ? sql.length : fin;
      actual += "\n";
      continue;
    }
    if (sql.startsWith("$$", i)) {
      comilla = "$$";
      actual += "$$";
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") comilla = ch;
    if (ch === ";") {
      if (actual.trim()) salida.push(actual.trim());
      actual = "";
      continue;
    }
    actual += ch;
  }
  if (actual.trim()) salida.push(actual.trim());
  return salida;
}
