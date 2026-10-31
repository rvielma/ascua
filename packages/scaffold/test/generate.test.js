import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

import { analizar, ayudaRejilla, consultaOpciones, consultasSql, datosAdmin, guardiaAdmin, marcoAdmin, nombres, panelAdmin, piscina, recurso, rejilla, rutas, ScaffoldError, singular } from "../generate.js";

const col = (name, sqlType, kind, extra = {}) => ({
  name,
  sqlType,
  kind,
  array: false,
  nullable: false,
  hasDefault: false,
  generated: false,
  ...extra,
});

/** Como lo describe `compile().tables` de brasa. */
const products = {
  name: "products",
  view: false,
  primaryKey: ["id"],
  columns: [
    col("id", "int4", "integer", { hasDefault: true }),
    col("sku", "text", "text"),
    col("description", "text", "text", { nullable: true }),
    col("price", "numeric", "decimal"),
    col("active", "bool", "boolean", { hasDefault: true }),
    col("category", "category", "enum", { hasDefault: true, values: ["tools", "books"] }),
    col("tags", "text[]", "text", { array: true, hasDefault: true }),
    col("meta", "jsonb", "json", { nullable: true }),
    col("created_at", "timestamptz", "datetime", { hasDefault: true }),
  ],
};

const rutasDe = (tabla, a) =>
  rutas(tabla, a, nombres(tabla), {
    db: { index: "../../db.js", nested: "../../db.js" },
    pool: { index: "../../pool.js", nested: "../../pool.js" },
    resource: { nested: "../../resources/x.js" },
    base: `/${tabla.name}`,
  });

describe("analizar", () => {
  it("deja fuera la clave serial, lo que no se edita y la auditoría", () => {
    const a = analizar(products, { mysql: false });
    expect(a.alCrear.map((c) => c.name)).toEqual(["sku", "description", "price", "active", "category"]);
    expect(a.fuera.map((c) => c.name)).toEqual(["tags", "meta"]);
    expect(a.claveAutomatica).toBe(true);
  });

  it("rechaza lo que no puede generar, con un mensaje", () => {
    expect(() => analizar({ ...products, view: true }, { mysql: false })).toThrow(ScaffoldError);
    // Una clave compuesta con AUTO_INCREMENT: MySQL no la devuelve entera al insertar.
    expect(() => analizar({ ...products, primaryKey: ["id", "sku"] }, { mysql: true })).toThrow(/AUTO_INCREMENT/);
    const obligatoria = { ...products, columns: [...products.columns, col("doc", "jsonb", "json")] };
    expect(() => analizar(obligatoria, { mysql: false })).toThrow(/doc/);
  });
});

describe("consultas", () => {
  it("Postgres: RETURNING la clave y parámetros con nombre", () => {
    const sql = consultasSql(products, analizar(products, { mysql: false }), nombres(products));
    expect(sql).toContain("-- name: ListProducts :many\nSELECT * FROM products\nORDER BY id DESC\nLIMIT :limit OFFSET :offset;");
    expect(sql).toContain("-- name: CreateProduct :one\nINSERT INTO products (sku, description, price, active, category)\nVALUES (:sku, :description, :price, :active, :category)\nRETURNING id;");
    expect(sql).toContain("UPDATE products\nSET sku = :sku,");
    expect(sql).toContain("-- name: DeleteProduct :execrows\nDELETE FROM products WHERE id = :id;");
  });

  it("MySQL: :execlastid y comillas invertidas donde hacen falta", () => {
    const tabla = { ...products, name: "order", columns: [...products.columns, col("key", "text", "text", { nullable: true })] };
    const sql = consultasSql(tabla, analizar(tabla, { mysql: true }), nombres(tabla));
    expect(sql).toContain("-- name: CreateOrder :execlastid\nINSERT INTO `order` (");
    expect(sql).toContain("`key`");
  });

  it("singular de los nombres de tablas", () => {
    expect(["posts", "categories", "boxes", "status", "people"].map(singular)).toEqual(["post", "category", "box", "status", "people"]);
  });
});

describe("recurso", () => {
  it("esquema de field según el tipo y la nulabilidad", () => {
    const a = analizar(products, { mysql: false });
    const r = recurso(products, a, nombres(products), { db: "../db.js", enums: new Set(["category"]) });
    expect(r).toContain("  sku: field.text(),");
    expect(r).toContain("  description: field.optional(field.text()),");
    expect(r).toContain("  price: field.number(),");
    expect(r).toContain("  active: field.checkbox(),");
    expect(r).toContain("  category: field.choice(categoryValues),");
    expect(r).toContain('import { categoryValues, type Queryable, type GetProductRow } from "../db.js";');
    expect(r).toContain("description: data.description ?? null,");
    expect(r).toContain('<textarea name="description">');
    expect(r).toContain('if (e?.code === "23503") {');
  });

  it("con clave escrita por el usuario, el alta la pide y la edición no", () => {
    const countries = { name: "countries", view: false, primaryKey: ["code"], columns: [col("code", "text", "text"), col("name", "text", "text"), col("contact_email", "text", "text", { nullable: true })] };
    const a = analizar(countries, { mysql: false });
    const r = recurso(countries, a, nombres(countries), { db: "../db.js", enums: new Set() });
    expect(r).toContain("export const NewCountryForm = fields({\n  code: field.text(),\n  ...shape,\n});");
    expect(r).toContain("contact_email: field.optional(field.email()),");
    const { nuevo, editar } = rutasDe(countries, a);
    expect(nuevo).toContain("withKey=${true}");
    expect(nuevo).toContain("{ ...countryParams(result.data), code: result.data.code }");
    expect(editar).not.toContain("withKey");
  });
});

describe("rutas", () => {
  it("la clave de la URL se valida antes de ir a la base", () => {
    const { editar, index } = rutasDe(products, analizar(products, { mysql: false }));
    expect(editar).toContain("if (!(/^\\d+$/.test(id))) throw notFound();\n  return { id: Number(id) };");
    expect(editar).toContain("async delete({ params, formData }: ActionContext<Params>)");
    expect(editar).toContain("return rejected(error, formData);");
    expect(index).toContain("limit: PAGE + 1");
  });

  it("int8 de Postgres entra como texto, para no perder precisión", () => {
    const tabla = { ...products, columns: [col("id", "int8", "integer", { hasDefault: true }), ...products.columns.slice(1)] };
    const { editar } = rutasDe(tabla, analizar(tabla, { mysql: false }));
    expect(editar).toContain("  return { id: id };\n}");
  });
});

describe("pool", () => {
  it("migra una vez y reintenta si falla", () => {
    const pg = piscina({ mysql: false, migrate: true, db: "./db.js" });
    expect(pg).toContain('import pg from "pg";');
    expect(pg).toContain("ready ??= migrate(pool)");
    expect(piscina({ mysql: true, migrate: false, db: "./db.js" })).not.toContain("migrate");
  });
});

describe("grilla", () => {
  const a = analizar(products, { mysql: false });
  const g = rejilla(products, a, nombres(products), {
    db: "../../db.js",
    pool: "../../pool.js",
    resource: "../../resources/products.js",
    grid: "../../resources/grid.js",
    base: "/products",
    enums: new Set(["category"]),
  });

  it("valida cada fila cambiada y guarda todo en una transacción", () => {
    expect(g).toContain('const COLUMNS = ["sku", "description", "price", "active", "category"] as const;');
    expect(g).toContain("const result = await validate(ProductForm, row.values);");
    expect(g).toContain("await transaction(await db(), async (tx) => {");
    expect(g).toContain("await updateProduct(tx, { ...productParams(row.data), ...key(row.key) });");
    expect(g).toContain("return fail(409, { errors: { [current]: taken.data.errors }, values } satisfies Failed);");
    expect(g).toContain('<select name=${`c${r.index}.category`}><For each=${() => categoryValues}');
  });

  it("readGrid: solo las filas cambiadas, y una casilla desmarcada no llega", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ascua-scaffold-"));
    const archivo = join(dir, "grid.ts");
    writeFileSync(archivo, ayudaRejilla());
    const { readGrid } = await import(pathToFileURL(archivo).href);
    const fd = new FormData();
    fd.set("k0", "1");
    fd.set("w0", JSON.stringify({ name: "Saw", active: "on" }));
    fd.set("c0.name", "Saw");
    fd.set("k1", "2");
    fd.set("w1", JSON.stringify({ name: "Book", active: "" }));
    fd.set("c1.name", "Book");
    fd.set("k2", "3");
    fd.set("w2", JSON.stringify({ name: "Rake", active: "" }));
    fd.set("c2.name", "Rake XL");
    const { rows, changed } = readGrid(fd, ["name", "active"]);
    expect(rows.map((r) => r.key)).toEqual(["1", "2", "3"]);
    // La 1 desmarcó la casilla; la 2 no cambió; la 3 cambió el nombre.
    expect(changed).toEqual([
      { key: "1", values: { name: "Saw" } },
      { key: "3", values: { name: "Rake XL" } },
    ]);
  });
});

describe("admin", () => {
  it("sin ADMIN_PASSWORD no existe; con ella, HTTP Basic comparado sin atajos", () => {
    const g = guardiaAdmin();
    expect(g).toContain("if (!password) throw notFound();");
    expect(g).toContain('process.env.ADMIN_USER || "admin"');
    expect(g).toContain("status: 401");
    expect(g).toContain('"www-authenticate": \'Basic realm="admin", charset="UTF-8"\'');
    expect(g).toContain('"x-robots-tag": "noindex"');
    // UTF-8 antes de base64: btoa sola falla con una contraseña con ñ.
    expect(g).toContain("new TextEncoder().encode(text)");
  });

  it("las tablas y las que quedaron fuera, sin comillas invertidas", () => {
    const d = datosAdmin([{ name: "order_items", path: "/admin/order-items" }], [{ name: "v", reason: "`v` is a view" }]);
    expect(d).toContain('{ name: "order_items", label: "Order items", path: "/admin/order-items", grid: true },');
    expect(d).toContain('{ name: "v", reason: "v is a view" },');
  });

  it("el panel y la barra leen la lista de tablas", () => {
    expect(marcoAdmin("../../resources/admin.js")).toContain('import { adminTables } from "../../resources/admin.js";');
    expect(panelAdmin("../../resources/admin.js")).toContain("<Show when=${() => skippedTables.length > 0}>");
  });
});

describe("relaciones", () => {
  const categories = { name: "categories", view: false, primaryKey: ["id"], columns: [col("id", "int4", "integer", { hasDefault: true }), col("slug", "text", "text"), col("name", "text", "text")] };
  const items = {
    name: "items",
    view: false,
    primaryKey: ["id"],
    columns: [
      col("id", "int4", "integer", { hasDefault: true }),
      col("category_id", "int4", "integer", { nullable: true, references: { table: "categories", column: "id" } }),
      col("title", "text", "text"),
    ],
  };
  const a = analizar(items, { mysql: false, tablas: [categories, items] });
  const n = nombres(items);

  it("la etiqueta es la columna con nombre de nombre, y la consulta trae las opciones", () => {
    expect(a.relaciones.map((r) => [r.columna.name, r.tabla, r.valor, r.etiqueta])).toEqual([["category_id", "categories", "id", "name"]]);
    expect(consultaOpciones(n, a.relaciones[0])).toBe("ItemCategoryIdOptions");
    expect(consultasSql(items, a, n)).toContain("-- name: ItemCategoryIdOptions :many\n-- The choices for category_id, by name.\nSELECT id AS value, name AS label FROM categories\nORDER BY name\nLIMIT 1000;");
  });

  it("el formulario elige de una lista, y la lista muestra el nombre", () => {
    const r = recurso(items, a, n, { db: "../db.js", enums: new Set() });
    expect(r).toContain("export type Options = { category_id: Option[] };");
    expect(r).toContain("export async function itemOptions(db: Queryable): Promise<Options> {");
    expect(r).toContain('<select name="category_id"><option value=""></option>');
    expect(r).toContain("<For each=${() => props.options.category_id}");
    const { index, nuevo, editar } = rutasDe(items, a);
    expect(index).toContain("<td>${label(data.options.category_id, r.category_id)}</td>");
    expect(nuevo).toContain("return { options: await itemOptions(await db()) };");
    expect(editar).toContain("return { row, options: await itemOptions(await db()) };");
  });

  it("sin relaciones, Options vacío y sin consultas de más", () => {
    const b = analizar(products, { mysql: false, tablas: [products] });
    expect(b.relaciones).toEqual([]);
    expect(recurso(products, b, nombres(products), { db: "../db.js", enums: new Set(["category"]) })).toContain("export type Options = Record<string, never>;");
  });
});

describe("claves compuestas", () => {
  const lines = {
    name: "order_lines",
    view: false,
    primaryKey: ["order_id", "line"],
    columns: [col("order_id", "int8", "integer"), col("line", "int4", "integer"), col("qty", "int4", "integer")],
  };
  const a = analizar(lines, { mysql: false });
  const n = nombres(lines);

  it("el SQL filtra por todas las partes y devuelve la clave entera", () => {
    const sql = consultasSql(lines, a, n);
    expect(sql).toContain("SELECT * FROM order_lines WHERE order_id = :order_id AND line = :line;");
    expect(sql).toContain("ORDER BY order_id DESC, line DESC");
    expect(sql).toContain("RETURNING order_id, line;");
    expect(sql).toContain("UPDATE order_lines\nSET qty = :qty\nWHERE order_id = :order_id AND line = :line;");
  });

  it("la URL lleva las partes separadas por comas, y se validan una a una", () => {
    const { index, editar, nuevo } = rutasDe(lines, a);
    expect(editar).toContain("if (parts.length !== 2) throw notFound();");
    expect(editar).toContain("if (!(/^\\d+$/.test(k0) && /^\\d+$/.test(k1))) throw notFound();");
    expect(editar).toContain("return { order_id: k0, line: Number(k1) };");
    expect(index).toContain('[r.order_id, r.line].map((v) => encodeURIComponent(String(v))).join(",")');
    expect(nuevo).toContain("{ ...orderLineParams(result.data), order_id: result.data.order_id, line: result.data.line }");
    // El alta pide la clave entera; la edición, no.
    const r = recurso(lines, a, n, { db: "../db.js", enums: new Set() });
    expect(r).toContain("export const NewOrderLineForm = fields({\n  order_id: field.number({ integer: true }),\n  line: field.number({ integer: true }),\n  ...shape,\n});");
  });

  it("una tabla puente se crea y se borra, sin edición ni grilla", () => {
    const tags = {
      name: "post_tags",
      view: false,
      primaryKey: ["post_id", "tag_id"],
      columns: [col("post_id", "int4", "integer"), col("tag_id", "int4", "integer")],
    };
    const b = analizar(tags, { mysql: false });
    expect(b.alEditar).toEqual([]);
    expect(b.conGrilla).toBe(false);
    const sql = consultasSql(tags, b, nombres(tags));
    expect(sql).not.toContain("UPDATE");
    const { index, editar } = rutasDe(tags, b);
    expect(index).not.toContain("Edit as a grid");
    expect(editar).not.toContain("<button>Save</button>");
    expect(editar).toContain('<form method="post" action="?/delete">');
  });
});
