import { describe, expect, it } from "vitest";

import { analizar, consultasSql, nombres, piscina, recurso, rutas, ScaffoldError, singular } from "../generate.js";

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
    expect(() => analizar({ ...products, primaryKey: ["id", "sku"] }, { mysql: false })).toThrow(/compuesta|composite/);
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
    expect(r).toContain('import { categoryValues, type GetProductRow } from "../db.js";');
    expect(r).toContain("description: data.description ?? null,");
    expect(r).toContain('<textarea name="description">');
    expect(r).toContain('if (e?.code !== "23505") throw error;');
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
    expect(editar).toContain("if (!(/^\\d+$/.test(id))) throw notFound();\n  return Number(id);");
    expect(editar).toContain("async delete({ params }: ActionContext<Params>)");
    expect(editar).toContain("return duplicate(error, formData);");
    expect(index).toContain("limit: PAGE + 1");
  });

  it("int8 de Postgres entra como texto, para no perder precisión", () => {
    const tabla = { ...products, columns: [col("id", "int8", "integer", { hasDefault: true }), ...products.columns.slice(1)] };
    const { editar } = rutasDe(tabla, analizar(tabla, { mysql: false }));
    expect(editar).toContain("  return id;\n}");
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
