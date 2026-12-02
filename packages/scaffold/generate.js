/**
 * De una tabla del esquema de brasa a los archivos de un recurso: consultas,
 * esquema del formulario y rutas. Sin E/S: recibe la tabla y devuelve
 * `{ ruta: contenido }`, para poder probarlo sin disco ni base.
 */

const español = /^es/i.test(process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || "");
export const t = (es, en) => (español ? es : en);

/** Lo que el formulario sabe editar; el resto (json, binarios, arreglos…) se deja fuera. */
const EDITABLES = new Set(["integer", "decimal", "number", "boolean", "text", "uuid", "date", "datetime", "time", "enum"]);

/** Columnas de auditoría que la base llena sola: con DEFAULT, no van al formulario. */
const AUTOMATICAS = new Set(["created_at", "updated_at", "inserted_at", "createdAt", "updatedAt"]);

/** Columnas de texto largo: `<textarea>` en vez de `<input>`. */
const LARGAS = /^(body|content|description|bio|notes?|text|summary|comment)$/i;

/** Palabras reservadas que no pueden ir sin comillas como nombre de columna o tabla. */
const RESERVADAS = new Set(
  "all and any as asc both case check column constraint create default desc distinct do else end false for foreign from grant group having in into is key limit not null offset on or order primary references select table then to true union unique user using when where with".split(
    " ",
  ),
);

/** `list_posts` → `["list", "posts"]`. */
function palabras(n) {
  return n
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((p) => p.toLowerCase());
}

export const pascal = (n) => palabras(n).map((p) => p[0].toUpperCase() + p.slice(1)).join("");
export const camel = (n) => {
  const p = pascal(n);
  return p[0].toLowerCase() + p.slice(1);
};

/** Singular en inglés, lo justo para nombres de tablas: posts → post, categories → category. */
export function singular(n) {
  if (/ies$/i.test(n)) return n.slice(0, -3) + "y";
  if (/(ss|us|is)$/i.test(n)) return n;
  if (/(x|ch|sh|ss)es$/i.test(n)) return n.slice(0, -2);
  if (/s$/i.test(n)) return n.slice(0, -1);
  return n;
}

/** `published_at` → `Published at`. */
export function etiqueta(n) {
  const p = palabras(n).join(" ");
  return p[0].toUpperCase() + p.slice(1);
}

/** El nombre en SQL, con comillas solo si hace falta. */
function sqlNombre(n, mysql) {
  const simple = mysql ? /^[A-Za-z_][A-Za-z0-9_]*$/ : /^[a-z_][a-z0-9_]*$/;
  if (simple.test(n) && !RESERVADAS.has(n.toLowerCase())) return n;
  return mysql ? "`" + n.replace(/`/g, "``") + "`" : '"' + n.replace(/"/g, '""') + '"';
}

const esIdentificador = (n) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(n);
export const propiedad = (n) => (esIdentificador(n) ? n : JSON.stringify(n));
export const acceso = (n) => (esIdentificador(n) ? `.${n}` : `[${JSON.stringify(n)}]`);

/** Error con un mensaje para quien usa la CLI, no una traza. */
export class ScaffoldError extends Error {}

/**
 * Qué columnas van en cada parte del recurso. Lanza `ScaffoldError` si la
 * tabla no se puede generar.
 */
export function analizar(tabla, { mysql, tablas = [] }) {
  if (tabla.view) throw new ScaffoldError(t(`\`${tabla.name}\` es una vista: no se puede editar`, `\`${tabla.name}\` is a view: it cannot be edited`));
  if (tabla.primaryKey.length === 0) {
    throw new ScaffoldError(t(`\`${tabla.name}\` no tiene clave primaria`, `\`${tabla.name}\` has no primary key`));
  }
  const claves = tabla.primaryKey.map((nombre) => tabla.columns.find((c) => c.name === nombre));
  for (const clave of claves) {
    if (!["integer", "text", "uuid"].includes(clave.kind) || clave.array) {
      throw new ScaffoldError(t(`la clave primaria \`${clave.name}\` es ${clave.sqlType}: se admite entero, texto o uuid`, `primary key \`${clave.name}\` is ${clave.sqlType}: integer, text or uuid are supported`));
    }
    if (!esIdentificador(clave.name)) {
      throw new ScaffoldError(t(`la columna \`${clave.name}\` no sirve como nombre de parámetro`, `column \`${clave.name}\` cannot be used as a parameter name`));
    }
  }
  // MySQL solo devuelve el id que generó un INSERT: con una clave compuesta
  // con AUTO_INCREMENT, no se sabría a qué fila ir después de crearla.
  if (mysql && claves.length > 1 && claves.some((c) => c.hasDefault)) {
    throw new ScaffoldError(
      t(`\`${tabla.name}\` tiene una clave compuesta con AUTO_INCREMENT: MySQL no devuelve la clave entera al insertar`, `\`${tabla.name}\` has a composite key with AUTO_INCREMENT: MySQL does not return the whole key on insert`),
    );
  }
  // La base pone la clave entera: un serial, una identidad, un DEFAULT.
  const claveAutomatica = claves.length === 1 && claves[0].hasDefault;
  const clave = claves[0];

  const editables = [];
  const fuera = [];
  for (const c of tabla.columns) {
    if (c.generated) continue;
    // Una parte de la clave con DEFAULT la pone la base.
    if (claves.includes(c) && c.hasDefault) continue;
    if (c.hasDefault && AUTOMATICAS.has(c.name)) continue;
    if (!EDITABLES.has(c.kind) || c.array) {
      if (!c.nullable && !c.hasDefault) {
        throw new ScaffoldError(
          t(
            `la columna \`${c.name}\` (${c.sqlType}) es obligatoria y el formulario no sabe editarla; dale un DEFAULT o hazla nullable`,
            `column \`${c.name}\` (${c.sqlType}) is required and the form cannot edit it; give it a DEFAULT or make it nullable`,
          ),
        );
      }
      fuera.push(c);
      continue;
    }
    if (!esIdentificador(c.name)) {
      throw new ScaffoldError(t(`la columna \`${c.name}\` no sirve como nombre de parámetro`, `column \`${c.name}\` cannot be used as a parameter name`));
    }
    editables.push(c);
  }
  // La clave se escribe al crear, pero no se cambia al editar. Una tabla puente
  // —post_tags (post_id, tag_id)— no tiene nada más: se crea y se borra.
  const alCrear = editables;
  const alEditar = editables.filter((c) => !claves.includes(c));
  if (alCrear.length === 0) throw new ScaffoldError(t(`\`${tabla.name}\` no tiene columnas que escribir`, `\`${tabla.name}\` has no columns to write`));
  // Lo que la clave pide al crear: las partes sin DEFAULT.
  const clavesAlCrear = claves.filter((c) => !c.hasDefault);

  const visibles = tabla.columns.filter((c) => !claves.includes(c) && EDITABLES.has(c.kind) && !c.array).slice(0, 4);

  // Las columnas que apuntan a otra tabla se eligen de una lista.
  const relaciones = [];
  for (const c of alCrear) {
    const destino = c.references && tablas.find((x) => x.name === c.references.table);
    if (!destino) continue;
    relaciones.push({ columna: c, tabla: destino.name, valor: c.references.column, etiqueta: etiquetaDe(destino, c.references.column) });
  }
  return { clave, claves, clavesAlCrear, claveAutomatica, alCrear, alEditar, fuera, visibles, relaciones, mysql, conGrilla: alEditar.length > 0 };
}

/** Las columnas que se prefieren para nombrar una fila de otra tabla. */
const ROTULOS = ["name", "title", "label", "full_name", "display_name", "username", "email", "code", "slug"];

/** Con qué columna se muestra una fila de `tabla` en una lista: su nombre, si tiene, o la clave. */
function etiquetaDe(tabla, valor) {
  const texto = tabla.columns.filter((c) => c.kind === "text" && !c.array);
  const preferida = ROTULOS.map((r) => texto.find((c) => c.name.toLowerCase() === r)).find(Boolean);
  return (preferida ?? texto.find((c) => c.name !== valor) ?? { name: valor }).name;
}

/** La relación de una columna, si apunta a otra tabla. */
export const relacionDe = (a, c) => a.relaciones.find((r) => r.columna === c);

/** El nombre de la consulta con las opciones de una columna: ProductCategoryIdOptions. */
export const consultaOpciones = (n, r) => `${n.uno}${pascal(r.columna.name)}Options`;

/** Los nombres de las consultas del recurso. */
export function nombres(tabla) {
  const plural = pascal(tabla.name);
  const uno = pascal(singular(tabla.name));
  return {
    plural,
    uno,
    list: `List${plural}`,
    get: `Get${uno}`,
    create: `Create${uno}`,
    update: `Update${uno}`,
    delete: `Delete${uno}`,
  };
}

/** El SQL de las cinco consultas. Los parámetros `:nombre` valen en Postgres y en MySQL. */
export function consultasSql(tabla, a, n) {
  const q = (x) => sqlNombre(x, a.mysql);
  const tab = q(tabla.name);
  const pk = a.claves.map((c) => q(c.name)).join(", ");
  const donde = a.claves.map((c) => `${q(c.name)} = :${c.name}`).join(" AND ");
  const orden = a.claves.map((c) => `${q(c.name)} DESC`).join(", ");
  const columnas = a.alCrear.map((c) => q(c.name)).join(", ");
  const valores = a.alCrear.map((c) => `:${c.name}`).join(", ");
  // En Postgres nada pone `updated_at` al editar (en MySQL, ON UPDATE): lo pone la consulta.
  const sello = !a.mysql && tabla.columns.some((c) => c.name === "updated_at" && c.hasDefault && c.kind === "datetime") ? [`updated_at = now()`] : [];
  const sets = [...a.alEditar.map((c) => `${q(c.name)} = :${c.name}`), ...sello].join(",\n    ");
  const crear =
    a.mysql
      ? `-- name: ${n.create} ${a.claveAutomatica ? ":execlastid" : ":exec"}\nINSERT INTO ${tab} (${columnas})\nVALUES (${valores});`
      : `-- name: ${n.create} :one\nINSERT INTO ${tab} (${columnas})\nVALUES (${valores})\nRETURNING ${pk};`;
  const actualizar = a.alEditar.length
    ? `-- name: ${n.update} :execrows\nUPDATE ${tab}\nSET ${sets}\nWHERE ${donde};\n\n`
    : "";
  return (
    `-- Generated by ascua-scaffold. Yours to edit: it is not generated again.\n\n` +
    `-- name: ${n.list} :many\nSELECT * FROM ${tab}\nORDER BY ${orden}\nLIMIT :limit OFFSET :offset;\n\n` +
    `-- name: ${n.get} :one\nSELECT * FROM ${tab} WHERE ${donde};\n\n` +
    `${crear}\n\n` +
    actualizar +
    `-- name: ${n.delete} :execrows\nDELETE FROM ${tab} WHERE ${donde};\n` +
    a.relaciones
      .map(
        (r) =>
          `\n-- name: ${consultaOpciones(n, r)} :many\n-- The choices for ${r.columna.name}, by ${r.etiqueta}.\n` +
          `SELECT ${q(r.valor)} AS value, ${q(r.etiqueta)} AS label FROM ${q(r.tabla)}\nORDER BY ${q(r.etiqueta)}\nLIMIT 1000;\n`,
      )
      .join("")
  );
}

/** El esquema de `field` para una columna. */
function campo(c, valoresEnum) {
  const opcional = (s) => (c.nullable ? `field.optional(${s})` : s);
  switch (c.kind) {
    case "integer":
      return opcional("field.number({ integer: true })");
    case "decimal":
    case "number":
      return opcional("field.number()");
    case "boolean":
      // Una casilla sin marcar es `false`, nunca nula.
      return "field.checkbox()";
    case "enum":
      return opcional(`field.choice(${valoresEnum})`);
    case "text":
      if (/(^|_)e-?mail$/i.test(c.name)) return opcional("field.email()");
      // Obligatorio solo si la base lo exige y no tiene DEFAULT.
      return c.nullable ? "field.optional(field.text())" : c.hasDefault ? "field.text({ min: 0 })" : "field.text()";
    default:
      // uuid, fechas y horas llegan como texto; la base las valida.
      return opcional("field.text()");
  }
}

/** El control HTML de una columna, dentro del `view` de `…Fields`. */
function control(c, valoresEnum, relacion) {
  const nombre = c.name;
  const v = `values${acceso(nombre)}`;
  const texto = `String(${v} ?? "")`;
  // El esquema exige todo lo NOT NULL salvo casillas y texto con DEFAULT (que acepta vacío).
  const req = !c.nullable && c.kind !== "boolean" && !(c.kind === "text" && c.hasDefault) ? " required" : "";
  let html;
  switch (relacion ? "relacion" : c.kind) {
    case "relacion": {
      const vacia = c.nullable ? `<option value=""></option>` : `<option value="" disabled prop:selected=\${!${v}}>Choose…</option>`;
      html =
        `<select name="${nombre}"${req}>${vacia}\n` +
        `          <For each=\${() => props.options${acceso(nombre)}} key=\${(o: Option) => o.value}\n` +
        `               render=\${(o: Option) => view\`<option value=\${o.value} prop:selected=\${${v} === o.value}>\${o.label}</option>\`}/>\n` +
        `        </select>`;
      break;
    }
    case "boolean":
      html = `<input type="checkbox" name="${nombre}" prop:checked=\${${v} === "on"}>`;
      break;
    case "enum": {
      const vacia = c.nullable ? `<option value=""></option>` : "";
      html =
        `<select name="${nombre}"${req}>${vacia}\n` +
        `          <For each=\${() => ${valoresEnum}} key=\${(v: string) => v}\n` +
        `               render=\${(v: string) => view\`<option prop:selected=\${${v} === v}>\${v}</option>\`}/>\n` +
        `        </select>`;
      break;
    }
    case "integer":
      html = `<input type="number" name="${nombre}" step="1" prop:value=\${${texto}}${req}>`;
      break;
    case "decimal":
    case "number":
      html = `<input type="number" name="${nombre}" step="any" prop:value=\${${texto}}${req}>`;
      break;
    case "date":
      html = `<input type="date" name="${nombre}" prop:value=\${${texto}}${req}>`;
      break;
    case "datetime":
      html = `<input type="datetime-local" name="${nombre}" prop:value=\${${texto}}${req}>`;
      break;
    case "time":
      html = `<input type="time" name="${nombre}" prop:value=\${${texto}}${req}>`;
      break;
    default:
      if (LARGAS.test(nombre)) html = `<textarea name="${nombre}"${req}>\${${texto}}</textarea>`;
      else if (/(^|_)e-?mail$/i.test(nombre)) html = `<input type="email" name="${nombre}" prop:value=\${${texto}}${req}>`;
      else html = `<input name="${nombre}" prop:value=\${${texto}}${req}>`;
  }
  return (
    `      <label>${etiqueta(nombre)}\n        ${html}\n      </label>\n` +
    `      <p class="error">\${errors${acceso(nombre)} ?? ""}</p>`
  );
}

/** Una fila de la base a los textos del formulario. */
function aTexto(c, fila) {
  const v = `${fila}${acceso(c.name)}`;
  switch (c.kind) {
    case "boolean":
      return `${v} ? "on" : ""`;
    case "date":
      return `${v} == null ? "" : toDate(${v})`;
    case "datetime":
      return `${v} == null ? "" : toDateTime(${v})`;
    default:
      return `${v} == null ? "" : String(${v})`;
  }
}

/**
 * `rejected()` del recurso: lo que la base rechaza por una restricción vuelve
 * al formulario con un 409 y el error bajo su columna, en vez de un 500. Un
 * UNIQUE repetido, una clave foránea que no existe y borrar algo que otras
 * filas usan. Postgres dice la columna en el `detail`; MySQL, en el mensaje
 * de la clave foránea, y en un UNIQUE solo el índice: ahí el error es general.
 */
function duplicado(mysql) {
  const deteccion = mysql
    ? `  const code = e?.code;
  // "… FOREIGN KEY (\`supplier_id\`) REFERENCES …"
  const column = /FOREIGN KEY \\(\`([^\`]+)\`\\)/.exec(String(e?.message))?.[1] ?? "";
  if (code === "ER_DUP_ENTRY") return reject("", "Already taken.");
  if (code === "ER_NO_REFERENCED_ROW_2") return reject(column, "Does not exist.");
  if (code === "ER_ROW_IS_REFERENCED_2") return reject("", "Still used by other rows.");
  throw error;`
    : `  // "Key (sku)=(H-1) already exists.", "Key (supplier_id)=(9) is not present in table …"
  const named = /^Key \\(([^)]+)\\)=/.exec(String(e?.detail))?.[1];
  const column = named && !named.includes(",") ? named : "";
  if (e?.code === "23505") return reject(column, "Already taken.");
  if (e?.code === "23503") {
    // Deleting a row that others point to says "still referenced".
    if (/still referenced/.test(String(e.detail))) return reject("", "Still used by other rows.");
    return reject(column, "Does not exist.");
  }
  throw error;`;
  return `/**
 * What the database rejected because of a constraint, as the same form again
 * with the error under its field (409): a repeated UNIQUE value, a key of
 * another table that does not exist, deleting a row others still use. Any
 * other error is thrown again.
 */
export function rejected(error: unknown, formData: FormData) {
  const e = error as { code?: unknown; detail?: unknown; message?: unknown } | null;
  const reject = (field: string, message: string) =>
    fail(409, { ok: false as const, errors: { [field]: message }, values: texts(formData) });
${deteccion}
}

/** The text fields of a form, to fill it in again. */
function texts(formData: FormData): FormValues {
  const values: Record<string, string> = {};
  for (const [name, value] of formData) if (typeof value === "string") values[name] = value;
  return values;
}
`;
}

/** `src/resources/<tabla>.ts`: los esquemas, los campos y las conversiones. */
export function recurso(tabla, a, n, { db, enums }) {
  const valoresEnum = (c) => (c.values ? (enums.has(c.sqlType) ? `${camel(c.sqlType)}Values` : JSON.stringify(c.values)) : "[]");
  const importsEnum = [...new Set(a.alCrear.filter((c) => c.kind === "enum" && enums.has(c.sqlType)).map((c) => `${camel(c.sqlType)}Values`))];
  const usaFechas = a.alEditar.some((c) => c.kind === "date" || c.kind === "datetime");
  const conClave = a.clavesAlCrear.length > 0;

  const esquema = a.alEditar.map((c) => `  ${propiedad(c.name)}: ${campo(c, valoresEnum(c))},`).join("\n");
  const controles = (cols) => cols.map((c) => control(c, valoresEnum(c), relacionDe(a, c))).join("\n");
  const funcionesOpciones = a.relaciones.map((r) => camel(consultaOpciones(n, r)));
  const opciones = a.relaciones.length
    ? `
/** The choices of the columns that point to other tables, as text. */
export async function ${camel(n.uno)}Options(db: Queryable): Promise<Options> {
  const [${a.relaciones.map((r) => camel(r.columna.name)).join(", ")}] = await Promise.all([
${funcionesOpciones.map((f) => `    ${f}(db),`).join("\n")}
  ]);
  const text = (rows: { value: unknown; label: unknown }[]) => rows.map((o) => ({ value: String(o.value), label: String(o.label ?? o.value) }));
  return {
${a.relaciones.map((r) => `    ${propiedad(r.columna.name)}: text(${camel(r.columna.name)}),`).join("\n")}
  };
}
`
    : `
/** The choices of the columns that point to other tables: ${tabla.name} has none. */
export async function ${camel(n.uno)}Options(_db: Queryable): Promise<Options> {
  return {};
}
`;
  const tipoOpciones = a.relaciones.length
    ? `{ ${a.relaciones.map((r) => `${propiedad(r.columna.name)}: Option[]`).join("; ")} }`
    : "Record<string, never>";
  const aParams = a.alEditar
    .map((c) => {
      const v = `data${acceso(c.name)}`;
      return `    ${propiedad(c.name)}: ${c.nullable && c.kind !== "boolean" ? `${v} ?? null` : v},`;
    })
    .join("\n");
  const aValores = a.alEditar.map((c) => `    ${propiedad(c.name)}: ${aTexto(c, "row")},`).join("\n");

  const fechas = usaFechas
    ? `
const pad = (n: number) => String(n).padStart(2, "0");
/** A \`Date\` as the value of \`<input type="date">\`. */
const toDate = (d: Date) => \`\${d.getFullYear()}-\${pad(d.getMonth() + 1)}-\${pad(d.getDate())}\`;
/** A \`Date\` as the value of \`<input type="datetime-local">\`, in local time. */
const toDateTime = (d: Date) => \`\${toDate(d)}T\${pad(d.getHours())}:\${pad(d.getMinutes())}\`;
`
    : "";

  const nuevoEsquema = conClave
    ? `
/** The new ${singular(tabla.name)} form: the same fields plus the key, which is not edited later. */
export const New${n.uno}Form = fields({
${a.clavesAlCrear.map((c) => `  ${propiedad(c.name)}: ${campo(c, valoresEnum(c))},`).join("\n")}
  ...shape,
});
`
    : `
/** Creating asks for the same fields: the key comes from the database. */
export const New${n.uno}Form = ${n.uno}Form;
`;

  const cuerpo = conClave
    ? `<Show when=\${() => props.withKey === true}>\n${controles(a.clavesAlCrear).replace(/^/gm, "  ")}\n      </Show>\n${controles(a.alEditar)}`
    : controles(a.alEditar);

  return `// Generated by ascua-scaffold from the \`${tabla.name}\` table. Yours to edit:
// it is not generated again.
import type { Infer } from "ascua";
import { fail, field, fields } from "vite-plugin-ascua/site";

import { ${[...importsEnum, ...funcionesOpciones, "type Queryable", `type ${n.get}Row`].join(", ")} } from "${db}";

const shape = {
${esquema}
};

/** What the ${singular(tabla.name)} form sends, validated on the server. */
export const ${n.uno}Form = fields(shape);
${nuevoEsquema}
export type ${n.uno}Data = Infer<typeof ${n.uno}Form>;
export type FormValues = Partial<Record<string, string | string[]>>;
export type FormErrors = Partial<Record<string, string>>;
/** One choice of a <select>: the value it sends and what it shows. */
export type Option = { value: string; label: string };
export type Options = ${tipoOpciones};
${fechas}
/** The form data as query parameters: empty optional fields become NULL. */
export function ${camel(n.uno)}Params(data: ${n.uno}Data) {
  return {
${aParams}
  };
}

${duplicado(a.mysql)}${opciones}
/** A row as the values of the form. */
export function ${camel(n.uno)}Values(row: ${n.get}Row): FormValues {
  return {
${aValores}
  };
}

/** The fields of the form, with the error of each one under it. */
export function ${n.uno}Fields(props: { values: FormValues; errors: FormErrors; options: Options${conClave ? "; withKey?: boolean" : ""} }) {
  const { values, errors } = props;
  return view\`
    <div class="fields">
${cuerpo}
      <p class="error">\${errors[""] ?? ""}</p>
      <style>
        .fields { display: grid; gap: .25rem; max-width: 32rem; }
        .fields label { display: grid; gap: .25rem; }
        .error { color: crimson; margin: 0; min-height: 1.25em; }
      </style>
    </div>\`;
}
`;
}

/** Cómo se valida y se convierte una parte de la clave que llega como texto en `v`. */
function parteClave(c, v, mysql) {
  if (c.kind === "integer") {
    // `int8` entra como texto para no perder precisión; los demás, como número.
    const ancho = c.sqlType === "int8" && !mysql;
    return { guarda: `/^\\d+$/.test(${v})`, valor: ancho ? v : `Number(${v})` };
  }
  if (c.kind === "uuid") return { guarda: `/^[0-9a-f-]{36}$/i.test(${v})`, valor: v };
  return { guarda: `${v} !== ""`, valor: v };
}

/**
 * `key(id)` en TypeScript: del texto de la clave a los parámetros de las
 * consultas, o un 404. Una clave compuesta va como sus partes, cada una
 * codificada, separadas por comas: `5,2`.
 */
export function funcionClave(a) {
  if (a.claves.length === 1) {
    const c = a.claves[0];
    const { guarda, valor } = parteClave(c, "id", a.mysql);
    return `/** The key from the URL, or a 404 if it cannot be one. */
function key(id: string) {
  if (!(${guarda})) throw notFound();
  return { ${propiedad(c.name)}: ${valor} };
}`;
  }
  const partes = a.claves.map((c, i) => parteClave(c, `k${i}`, a.mysql));
  return `/** The key from the URL —its parts, each one encoded, joined by commas— or a 404. */
function key(id: string) {
  const parts = id.split(",").map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return "";
    }
  });
  if (parts.length !== ${a.claves.length}) throw notFound();
  const [${a.claves.map((_, i) => `k${i}`).join(", ")}] = parts as [${a.claves.map(() => "string").join(", ")}];
  if (!(${partes.map((x) => x.guarda).join(" && ")})) throw notFound();
  return { ${a.claves.map((c, i) => `${propiedad(c.name)}: ${partes[i].valor}`).join(", ")} };
}`;
}

/** El texto de la clave de una fila (`src` es una expresión), como lo lee `key()`. */
export function textoClave(a, src) {
  if (a.claves.length === 1) return `String(${src}${acceso(a.claves[0].name)})`;
  return `[${a.claves.map((c) => `${src}${acceso(c.name)}`).join(", ")}].map((v) => encodeURIComponent(String(v))).join(",")`;
}

/** Las tres rutas del recurso. */
export function rutas(tabla, a, n, { db, pool, resource, base }) {
  // El texto de la clave de una fila y su enlace.
  const texto = (src) => textoClave(a, src);
  const enlace = (src) => `\`${base}/\${encodeURIComponent(${texto(src)})}\``;
  const titulo = etiqueta(tabla.name);
  const uno = etiqueta(singular(tabla.name)).toLowerCase();
  const forma = `${n.uno}Form`;
  const params = `${camel(n.uno)}Params`;
  const values = `${camel(n.uno)}Values`;
  const campos = `${n.uno}Fields`;
  const opcionesFn = `${camel(n.uno)}Options`;

  const cabeceras = [...a.claves.map((c) => c.name), ...a.visibles.map((c) => c.name)].map((c) => `<th>${etiqueta(c)}</th>`).join("");
  // Una columna que apunta a otra tabla se lee por su nombre, no por su clave.
  const conOpciones = [...a.claves, ...a.visibles].some((c) => relacionDe(a, c));
  const leer = (c) => (relacionDe(a, c) ? `label(data.options${acceso(c.name)}, r${acceso(c.name)})` : `String(r${acceso(c.name)})`);
  // La primera parte de la clave enlaza a la fila; las demás se leen.
  const celdasClave = a.claves
    .map((c, i) => (i === 0 ? `<td><a href=\${${enlace("r")}}>\${${leer(c)}}</a></td>` : `<td>\${${leer(c)}}</td>`))
    .join("");
  const celdas = a.visibles
    .map((c) => (relacionDe(a, c) ? `<td>\${label(data.options${acceso(c.name)}, r${acceso(c.name)})}</td>` : `<td>\${show(r${acceso(c.name)})}</td>`))
    .join("");

  const index = `// Generated by ascua-scaffold. Yours to edit: it is not generated again.
import type { LoadContext } from "vite-plugin-ascua/site";

import { ${camel(n.list)}, type ${n.list}Row } from "${db.index}";
import { db } from "${pool.index}";
${conOpciones ? `import { ${opcionesFn}, type Option } from "${resource.nested}";\n` : ""}
const PAGE = 50;

export const title = "${titulo}";

export async function load(_params: Record<string, string>, { url }: LoadContext) {
  const page = Math.max(1, Math.floor(Number(url.searchParams.get("page"))) || 1);
  // One more than a page, to know whether there is a next one.
  const rows = await ${camel(n.list)}(await db(), { limit: PAGE + 1, offset: (page - 1) * PAGE });
  return { page, rows: rows.slice(0, PAGE), more: rows.length > PAGE${conOpciones ? `, options: await ${opcionesFn}(await db())` : ""} };
}

/** How a value of any column reads in a cell. */
function show(value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toLocaleString();
  if (typeof value === "boolean") return value ? "yes" : "no";
  return String(value);
}
${conOpciones ? `
/** A key of another table, by its name. */
function label(options: Option[], value: unknown): string {
  return options.find((o) => o.value === String(value))?.label ?? show(value);
}
` : ""}

export default function ${n.plural}({ data }: { data: Awaited<ReturnType<typeof load>> }) {
  return view\`
    <section>
      <h1>${titulo}</h1>
      <p><a href="${base}/new">New ${uno}</a>${a.conGrilla ? ` · <a href="${base}/grid">Edit as a grid</a>` : ""}</p>
      <table>
        <thead><tr>${cabeceras}</tr></thead>
        <tbody>
          <For each=\${() => data.rows} key=\${(r: ${n.list}Row) => ${texto("r")}}
               render=\${(r: ${n.list}Row) => view\`<tr>${celdasClave}${celdas}</tr>\`}/>
        </tbody>
      </table>
      <nav>
        <Show when=\${() => data.page > 1}><a href=\${\`?page=\${data.page - 1}\`}>Previous</a></Show>
        <Show when=\${() => data.more}><a href=\${\`?page=\${data.page + 1}\`}>Next</a></Show>
      </nav>
    </section>\`;
}
`;

  const nuevaForma = `New${n.uno}Form`;
  const datos = a.clavesAlCrear.length
    ? `{ ...${params}(result.data), ${a.clavesAlCrear.map((c) => `${propiedad(c.name)}: result.data${acceso(c.name)}`).join(", ")} }`
    : `${params}(result.data)`;
  // Crear dentro de try: un UNIQUE repetido vuelve al formulario. La
  // redirección va fuera, porque también se lanza.
  const intento = (asignar, despues) =>
    `${asignar ? `let ${asignar};\n    ` : ""}try {\n      ${asignar ? `${asignar} = ` : ""}await ${camel(n.create)}(await db(), ${datos});\n    } catch (error) {\n      return rejected(error, formData);\n    }\n    throw redirect(${despues});`;
  const despuesDeCrear = a.mysql
    ? a.claveAutomatica
      ? intento("id", `\`${base}/\${id}\``)
      : intento(null, enlace("result.data"))
    : intento("row", enlace("row!"));

  const nuevo = `// Generated by ascua-scaffold. Yours to edit: it is not generated again.
import { fail, redirect, validate, type ActionContext, type FormResult } from "vite-plugin-ascua/site";

import { ${camel(n.create)} } from "${db.nested}";
import { db } from "${pool.nested}";
import { ${nuevaForma}, ${campos}, ${params}, ${opcionesFn}, rejected } from "${resource.nested}";

export const title = "New ${uno}";

export async function load() {
  return { options: await ${opcionesFn}(await db()) };
}

export const actions = {
  async default({ formData }: ActionContext) {
    const result = await validate(${nuevaForma}, formData);
    if (!result.ok) return fail(400, result);
    ${despuesDeCrear}
  },
};

export default function New${n.uno}({ data, form }: { data: Awaited<ReturnType<typeof load>>; form?: FormResult<typeof ${nuevaForma}> }) {
  const failed = form?.ok === false ? form : undefined;
  return view\`
    <section>
      <h1>New ${uno}</h1>
      <form method="post">
        <${campos} values=\${failed?.values ?? {}} errors=\${failed?.errors ?? {}} options=\${data.options}${a.claveAutomatica ? "" : " withKey=\${true}"}/>
        <button>Create</button>
      </form>
      <p><a href="${base}">Back</a></p>
    </section>\`;
}
`;

  const actualizar = a.alEditar.length
    ? `
  async default({ params, formData }: ActionContext<Params>) {
    const id = key(params.id);
    const result = await validate(${forma}, formData);
    if (!result.ok) return fail(400, result);
    let changed;
    try {
      changed = await ${camel(n.update)}(await db(), { ...${params}(result.data), ...id });
    } catch (error) {
      return rejected(error, formData);
    }
    if (changed === 0) throw notFound();
    throw redirect("${base}");
  },`
    : "";

  const editar = `// Generated by ascua-scaffold. Yours to edit: it is not generated again.
import { fail, notFound, redirect, validate, type ActionContext, type FormResult } from "vite-plugin-ascua/site";

import { ${[camel(n.get), a.alEditar.length ? camel(n.update) : null, camel(n.delete)].filter(Boolean).join(", ")} } from "${db.nested}";
import { db } from "${pool.nested}";
import { ${forma}, ${campos}, ${params}, ${values}, ${opcionesFn}, rejected } from "${resource.nested}";

type Params = { id: string };

${funcionClave(a)}

export const title = ({ id }: Params) => \`${etiqueta(singular(tabla.name))} \${id}\`;

export async function load({ id }: Params) {
  const row = await ${camel(n.get)}(await db(), key(id));
  if (!row) throw notFound();
  return { row, options: await ${opcionesFn}(await db()) };
}

export const actions = {${actualizar}
  async delete({ params, formData }: ActionContext<Params>) {
    try {
      await ${camel(n.delete)}(await db(), key(params.id));
    } catch (error) {
      return rejected(error, formData);
    }
    throw redirect("${base}");
  },
};

export default function Edit${n.uno}({ data, form }: { data: Awaited<ReturnType<typeof load>>; form?: FormResult<typeof ${forma}> }) {
  const failed = form?.ok === false ? form : undefined;
  // A rejected delete sends no fields: the form keeps showing the row.
  const shown = failed && Object.keys(failed.values).length > 0 ? failed.values : ${values}(data.row);
  return view\`
    <section>
      <h1>${etiqueta(singular(tabla.name))} \${${a.claves.map((c) => `String(data.row${acceso(c.name)})`).join(' + " · " + ')}}</h1>
      ${a.alEditar.length ? `<form method="post">
        <${campos} values=\${shown} errors=\${failed?.errors ?? {}} options=\${data.options}/>
        <button>Save</button>
      </form>
      ` : ""}<form method="post" action="?/delete">
        <button>Delete</button>
      </form>
      <p><a href="${base}">Back</a></p>
    </section>\`;
}
`;

  return { index, nuevo, editar };
}

/** `src/resources/grid.ts`: leer lo que manda una grilla. Uno para todo el sitio. */
export function ayudaRejilla() {
  return `// Generated by ascua-scaffold. Yours to edit: it is not generated again.
//
// A grid is a plain <form>: one row per record, one field per cell. Each row
// carries its key (k0, k1…) and the values it was shown with (w0, w1…), so
// the server only writes the rows that changed. Cell names are c<row>.<column>.

export type FormValues = Partial<Record<string, string | string[]>>;
export type FormErrors = Partial<Record<string, string>>;

/** A row of the grid: its key, as text, and the values of its fields. */
export interface GridRow {
  key: string;
  values: FormValues;
}

/** Every row the grid sent, and the ones that changed. */
export function readGrid(formData: FormData, columns: readonly string[]): { rows: GridRow[]; changed: GridRow[] } {
  const rows: GridRow[] = [];
  const changed: GridRow[] = [];
  for (let i = 0; formData.has(\`k\${i}\`); i++) {
    const key = String(formData.get(\`k\${i}\`));
    const values: FormValues = {};
    // An unchecked checkbox sends nothing, and stays missing: field.checkbox()
    // takes any value that arrived, even "", as checked.
    for (const column of columns) {
      const value = formData.get(\`c\${i}.\${column}\`);
      if (typeof value === "string") values[column] = value;
    }
    let was: FormValues = {};
    try {
      was = JSON.parse(String(formData.get(\`w\${i}\`) ?? "{}"));
    } catch {
      // Without what it was shown with, the row counts as changed.
    }
    rows.push({ key, values });
    if (columns.some((column) => (was[column] ?? "") !== (values[column] ?? ""))) changed.push({ key, values });
  }
  return { rows, changed };
}
`;
}

/** Una celda editable de la grilla, con su error debajo. */
function celda(c, valoresEnum, relacion) {
  const nombre = `\${\`c\${r.index}.${c.name}\`}`;
  const v = `r.values${acceso(c.name)}`;
  const texto = `String(${v} ?? "")`;
  let html;
  switch (relacion ? "relacion" : c.kind) {
    case "relacion": {
      const vacia = c.nullable ? `<option value=""></option>` : "";
      html =
        `<select name=${nombre}>${vacia}<For each=\${() => data.options${acceso(c.name)}} key=\${(o: Option) => o.value} ` +
        `render=\${(o: Option) => view\`<option value=\${o.value} prop:selected=\${${v} === o.value}>\${o.label}</option>\`}/></select>`;
      break;
    }
    case "boolean":
      html = `<input type="checkbox" name=${nombre} prop:checked=\${${v} === "on"}>`;
      break;
    case "enum": {
      const vacia = c.nullable ? `<option value=""></option>` : "";
      html =
        `<select name=${nombre}>${vacia}<For each=\${() => ${valoresEnum}} key=\${(v: string) => v} ` +
        `render=\${(v: string) => view\`<option prop:selected=\${${v} === v}>\${v}</option>\`}/></select>`;
      break;
    }
    case "integer":
      html = `<input type="number" step="1" name=${nombre} prop:value=\${${texto}}>`;
      break;
    case "decimal":
    case "number":
      html = `<input type="number" step="any" name=${nombre} prop:value=\${${texto}}>`;
      break;
    case "date":
      html = `<input type="date" name=${nombre} prop:value=\${${texto}}>`;
      break;
    case "datetime":
      html = `<input type="datetime-local" name=${nombre} prop:value=\${${texto}}>`;
      break;
    case "time":
      html = `<input type="time" name=${nombre} prop:value=\${${texto}}>`;
      break;
    default:
      html = `<input name=${nombre} prop:value=\${${texto}}>`;
  }
  return `<td>${html}<small class="error">\${r.errors${acceso(c.name)} ?? ""}</small></td>`;
}

/** Los valores de un enum en el código generado: `<x>Values` o escritos. */
export function valoresEnumDe(c, enums) {
  return c.values ? (enums.has(c.sqlType) ? `${camel(c.sqlType)}Values` : JSON.stringify(c.values)) : "[]";
}

/** `src/routes/<tabla>/grid.ts`: la página entera editable, como una DataWindow. */
export function rejilla(tabla, a, n, { db, pool, resource, grid, base, enums }) {
  const titulo = etiqueta(tabla.name);
  const forma = `${n.uno}Form`;
  const params = `${camel(n.uno)}Params`;
  const values = `${camel(n.uno)}Values`;
  const importsEnum = [...new Set(a.alEditar.filter((c) => c.kind === "enum" && enums.has(c.sqlType)).map((c) => `${camel(c.sqlType)}Values`))];
  const columnas = a.alEditar.map((c) => JSON.stringify(c.name)).join(", ");
  const cabeceras = [a.claves.map((c) => etiqueta(c.name)).join(" · "), ...a.alEditar.map((c) => etiqueta(c.name))].map((c) => `<th>${c}</th>`).join("");
  const celdas = a.alEditar.map((c) => celda(c, valoresEnumDe(c, enums), relacionDe(a, c))).join("\n               ");
  const opcionesFn = `${camel(n.uno)}Options`;

  return `// Generated by ascua-scaffold. Yours to edit: it is not generated again.
//
// Every ${singular(tabla.name)} of the page, editable at once. Saving validates each changed
// row with ${forma} and writes them all in one transaction: if one fails,
// none is written, and the error shows in its cell.
import { fail, notFound, redirect, validate, type ActionContext, type LoadContext } from "vite-plugin-ascua/site";

import { ${[...importsEnum, camel(n.list), "transaction", camel(n.update)].join(", ")} } from "${db}";
import { db } from "${pool}";
import { readGrid, type FormErrors, type FormValues } from "${grid}";
import { ${forma}, ${params}, ${values}, ${opcionesFn}, rejected, type ${n.uno}Data, type Option } from "${resource}";

const PAGE = 50;
const COLUMNS = [${columnas}] as const;

export const title = "${titulo}";

${funcionClave(a)}

export async function load(_params: Record<string, string>, { url }: LoadContext) {
  const page = Math.max(1, Math.floor(Number(url.searchParams.get("page"))) || 1);
  const rows = await ${camel(n.list)}(await db(), { limit: PAGE + 1, offset: (page - 1) * PAGE });
  return {
    page,
    more: rows.length > PAGE,
    rows: rows.slice(0, PAGE).map((row) => ({ key: ${textoClave(a, "row")}, values: ${values}(row) })),
    options: await ${opcionesFn}(await db()),
  };
}

/** What a failed save sends back: the errors and what was written, by row key. */
interface Failed {
  errors: Record<string, FormErrors>;
  values: Record<string, FormValues>;
}

export const actions = {
  async default({ formData, url }: ActionContext) {
    const { rows, changed } = readGrid(formData, COLUMNS);
    const values = Object.fromEntries(rows.map((row) => [row.key, row.values]));
    const errors: Record<string, FormErrors> = {};
    const valid: { key: string; data: ${n.uno}Data }[] = [];
    for (const row of changed) {
      const result = await validate(${forma}, row.values);
      if (result.ok) valid.push({ key: row.key, data: result.data });
      else errors[row.key] = result.errors;
    }
    if (Object.keys(errors).length) return fail(400, { errors, values } satisfies Failed);

    let current = "";
    try {
      await transaction(await db(), async (tx) => {
        for (const row of valid) {
          current = row.key;
          await ${camel(n.update)}(tx, { ...${params}(row.data), ...key(row.key) });
        }
      });
    } catch (error) {
      // A repeated UNIQUE value or a missing key: the error goes under that row's cell.
      const taken = rejected(error, new FormData());
      return fail(409, { errors: { [current]: taken.data.errors }, values } satisfies Failed);
    }
    throw redirect(url.pathname + url.search);
  },
};

export default function ${n.plural}Grid({ data, form }: { data: Awaited<ReturnType<typeof load>>; form?: Failed }) {
  const rows = data.rows.map((row, index) => ({
    index,
    key: row.key,
    was: JSON.stringify(row.values),
    values: form?.values[row.key] ?? row.values,
    errors: form?.errors[row.key] ?? {},
  }));
  type Row = (typeof rows)[number];
  return view\`
    <section>
      <h1>${titulo}</h1>
      <p><a href="${base}">List</a> · <a href="${base}/new">New ${etiqueta(singular(tabla.name)).toLowerCase()}</a></p>
      <form method="post">
        <table class="grid">
          <thead><tr>${cabeceras}</tr></thead>
          <tbody>
            <For each=\${() => rows} key=\${(r: Row) => r.key}
                 render=\${(r: Row) => view\`<tr>
               <td><a href=\${\`${base}/\${encodeURIComponent(r.key)}\`}>\${r.key}</a><input type="hidden" name=\${\`k\${r.index}\`} value=\${r.key}><input type="hidden" name=\${\`w\${r.index}\`} value=\${r.was}><small class="error">\${r.errors[""] ?? ""}</small></td>
               ${celdas}
             </tr>\`}/>
          </tbody>
        </table>
        <button>Save changes</button>
      </form>
      <nav>
        <Show when=\${() => data.page > 1}><a href=\${\`?page=\${data.page - 1}\`}>Previous</a></Show>
        <Show when=\${() => data.more}><a href=\${\`?page=\${data.page + 1}\`}>Next</a></Show>
      </nav>
      <style>
        .grid input, .grid select { width: 100%; box-sizing: border-box; }
        .grid input[type="checkbox"] { width: auto; }
        .grid td { vertical-align: top; }
        .error { display: block; color: crimson; }
      </style>
    </section>\`;
}
`;
}

/** `src/resources/admin.ts`: las tablas del admin. Se reescribe en cada `--admin`. */
export function datosAdmin(incluidas, saltadas) {
  const filas = incluidas.map((x) => `  { name: ${JSON.stringify(x.name)}, label: ${JSON.stringify(etiqueta(x.name))}, path: ${JSON.stringify(x.path)}, grid: ${x.grid !== false} },`).join("\n");
  // Los motivos vienen de la CLI, con \`nombres\` entre comillas invertidas: en la página, sin ellas.
  const fuera = saltadas.map((x) => `  { name: ${JSON.stringify(x.name)}, reason: ${JSON.stringify(x.reason.replace(/\`/g, ""))} },`).join("\n");
  return `// Written by \`ascua-scaffold --admin\` each time it runs: edits here are lost.

/** The tables the admin manages, in the order of the migrations. */
export const adminTables: readonly { name: string; label: string; path: string; grid: boolean }[] = [
${filas}
];

/** The tables it left out, and why. */
export const skippedTables: readonly { name: string; reason: string }[] = [
${fuera}
];
`;
}

/** `src/routes/admin/_middleware.ts`: sin contraseña configurada, el admin no existe. */
export function guardiaAdmin() {
  return `// Generated by ascua-scaffold. Yours to edit: it is not generated again.
import { notFound, type Middleware } from "vite-plugin-ascua/site";

/**
 * The admin asks for a user and a password (HTTP Basic): ADMIN_USER, "admin"
 * by default, and ADMIN_PASSWORD. Without ADMIN_PASSWORD the admin does not
 * exist: every page under /admin is a 404. Serve it over HTTPS only, and swap
 * this for the site's own sign-in (passkeys, a session) when it has one.
 */
const middleware: Middleware = ({ request, setHeaders }) => {
  setHeaders({ "cache-control": "no-store", "x-robots-tag": "noindex" });
  const password = process.env.ADMIN_PASSWORD;
  if (!password) throw notFound();
  const expected = \`Basic \${base64(\`\${process.env.ADMIN_USER || "admin"}:\${password}\`)}\`;
  if (!same(request.headers.get("authorization") ?? "", expected)) {
    return new Response("Sign in to the admin.", {
      status: 401,
      headers: { "www-authenticate": 'Basic realm="admin", charset="UTF-8"', "cache-control": "no-store" },
    });
  }
};

export default middleware;

/** UTF-8 to base64, the same on Node and on Workers. */
function base64(text: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(text)));
}

/** Compares without stopping at the first difference: the time it takes does not tell how much matched. */
function same(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
`;
}

/** `src/routes/admin/_layout.ts`: la barra con las tablas. */
export function marcoAdmin(datos) {
  return `// Generated by ascua-scaffold. Yours to edit: it is not generated again.
import type { LayoutProps } from "vite-plugin-ascua/site";

import { adminTables } from "${datos}";

type AdminTable = (typeof adminTables)[number];

/** Every admin page: the tables on the side, the page on the right. */
export default function AdminLayout(props: LayoutProps) {
  const frame = view\`
    <div class="admin">
      <nav>
        <a href="/admin"><strong>Admin</strong></a>
        <For each=\${() => adminTables} key=\${(t: AdminTable) => t.name}
             render=\${(t: AdminTable) => view\`<a href=\${t.path} class:current=\${props.path.startsWith(t.path)}>\${t.label}</a>\`}/>
      </nav>
      <div class="page"></div>
      <style>
        .admin { display: grid; grid-template-columns: 12rem 1fr; gap: 1.5rem; }
        .admin nav { display: grid; align-content: start; gap: .25rem; }
        .admin nav .current { font-weight: bold; }
        @media (max-width: 40rem) { .admin { grid-template-columns: 1fr; } }
      </style>
    </div>\`;
  props.children(frame.querySelector(".page")!);
  return frame;
}
`;
}

/** `src/routes/admin/index.ts`: el panel. */
export function panelAdmin(datos) {
  return `// Generated by ascua-scaffold. Yours to edit: it is not generated again.
import { adminTables, skippedTables } from "${datos}";

export const title = "Admin";

type AdminTable = (typeof adminTables)[number];
type Skipped = (typeof skippedTables)[number];

export default function Admin() {
  return view\`
    <section>
      <h1>Admin</h1>
      <table>
        <thead><tr><th>Table</th><th></th></tr></thead>
        <tbody>
          <For each=\${() => adminTables} key=\${(t: AdminTable) => t.name}
               render=\${(t: AdminTable) => view\`<tr><td><a href=\${t.path}>\${t.label}</a></td><td><a href=\${\`\${t.path}/new\`}>New</a><Show when=\${() => t.grid}> · <a href=\${\`\${t.path}/grid\`}>Grid</a></Show></td></tr>\`}/>
        </tbody>
      </table>
      <Show when=\${() => skippedTables.length > 0}>
        <h2>Left out</h2>
        <ul>
          <For each=\${() => skippedTables} key=\${(t: Skipped) => t.name}
               render=\${(t: Skipped) => view\`<li><code>\${t.name}</code>: \${t.reason}</li>\`}/>
        </ul>
      </Show>
    </section>\`;
}
`;
}

/** `src/pool.ts`: un pool para todo el servidor, con las migraciones aplicadas una vez. */
export function piscina({ mysql, migrate, db }) {
  if (mysql) {
    return `// Generated by ascua-scaffold. Yours to edit: it is not generated again.
import mysql from "mysql2/promise";
${migrate ? `\nimport { migrate } from "${db}";\n` : ""}
// DATABASE_URL from .env in development (\`ascua new\` writes one). A variable
// already set wins, and without a .env nothing changes.
try {
  process.loadEnvFile();
} catch {}

/** One pool for the whole server, from DATABASE_URL. */
export const pool = mysql.createPool(process.env.DATABASE_URL ?? "mysql://root@127.0.0.1/app");
${
  migrate
    ? `
let ready: Promise<typeof pool> | undefined;

/** The pool, once the pending migrations are applied. A failure is retried on the next request. */
export function db(): Promise<typeof pool> {
  ready ??= migrate(pool).then(
    () => pool,
    (error) => {
      ready = undefined;
      throw error;
    },
  );
  return ready;
}
`
    : `
/** The pool. Migrations are applied by hand. */
export async function db(): Promise<typeof pool> {
  return pool;
}
`
}`;
  }
  return `// Generated by ascua-scaffold. Yours to edit: it is not generated again.
import pg from "pg";
${migrate ? `\nimport { migrate } from "${db}";\n` : ""}
// DATABASE_URL from .env in development (\`ascua new\` writes one). A variable
// already set wins, and without a .env nothing changes.
try {
  process.loadEnvFile();
} catch {}

/** One pool for the whole server: DATABASE_URL, or the PG* variables. */
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
${
  migrate
    ? `
let ready: Promise<pg.Pool> | undefined;

/** The pool, once the pending migrations are applied. A failure is retried on the next request. */
export function db(): Promise<pg.Pool> {
  ready ??= migrate(pool).then(
    () => pool,
    (error) => {
      ready = undefined;
      throw error;
    },
  );
  return ready;
}
`
    : `
/** The pool. Migrations are applied by hand. */
export async function db(): Promise<pg.Pool> {
  return pool;
}
`
}`;
}
