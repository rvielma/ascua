import { describe, expect, it } from "vitest";

import { ScaffoldError } from "../generate.js";
import { leerCampos, migracionCrear, nombreTabla, partesMigracion, resumenSentencia, selloLibre, sentenciasDe, serpiente } from "../migration.js";

const col = (name, sqlType, kind, extra = {}) => ({ name, sqlType, kind, array: false, nullable: false, hasDefault: false, generated: false, ...extra });
const users = { name: "users", view: false, primaryKey: ["id"], columns: [col("id", "int8", "integer", { hasDefault: true }), col("name", "text", "text")] };

describe("nombres", () => {
  it("del modelo a la tabla, como Rails", () => {
    expect(nombreTabla("Post")).toBe("posts");
    expect(nombreTabla("posts")).toBe("posts");
    expect(nombreTabla("BlogPost")).toBe("blog_posts");
    expect(nombreTabla("Category")).toBe("categories");
    expect(nombreTabla("Box")).toBe("boxes");
    expect(serpiente("AddSlugToPosts")).toBe("add_slug_to_posts");
  });
});

describe("leerCampos", () => {
  it("tipos, obligatorios, precisión y modificadores", () => {
    const [titulo, precio, sku, autor] = leerCampos(["title:string!", "price:decimal{8,2}", "sku:string:uniq", "user:references"]);
    expect(titulo).toMatchObject({ columna: "title", tipo: "string", requerido: true });
    expect(precio).toMatchObject({ tipo: "decimal", largo: 8, escala: 2, requerido: false });
    expect(sku).toMatchObject({ unico: true, indice: false });
    expect(autor).toMatchObject({ columna: "user_id", destino: "users", requerido: true, indice: true });
  });

  it("sin tipo es string", () => {
    expect(leerCampos(["name"])[0].tipo).toBe("string");
  });

  it("dice qué está mal", () => {
    expect(() => leerCampos(["name:strin"])).toThrow(/strin/);
    expect(() => leerCampos(["price:decimal8", "price:decimal2"])).toThrow(/{…}/);
    expect(() => leerCampos(["id:integer"])).toThrow(ScaffoldError);
    expect(() => leerCampos(["a:string", "a:text"])).toThrow(/repe/);
    expect(() => leerCampos(["a:string:sorted"])).toThrow(/uniq/);
  });
});

describe("migracionCrear", () => {
  const campos = () => leerCampos(["title:string!", "published:boolean", "user:references", "slug:string:index"]);

  it("Postgres: serial, referencia con el tipo de la clave, índices y timestamps", () => {
    const { sql, sentencias } = migracionCrear("posts", campos(), { mysql: false, tablas: [users] });
    expect(sql).toContain("id serial PRIMARY KEY");
    expect(sql).toContain("title text NOT NULL");
    expect(sql).toContain("published boolean NOT NULL DEFAULT false");
    expect(sql).toContain("user_id bigint NOT NULL REFERENCES users (id)");
    expect(sql).toContain("updated_at timestamptz NOT NULL DEFAULT now()");
    expect(sentencias.map(resumenSentencia)).toEqual(["create_table(posts)", "add_index(posts, user_id)", "add_index(posts, slug)"]);
  });

  it("MySQL: varchar, FOREIGN KEY sin índice aparte, ON UPDATE", () => {
    const { sql, sentencias } = migracionCrear("posts", campos(), { mysql: true, tablas: [users] });
    expect(sql).toContain("title varchar(255) NOT NULL");
    expect(sql).toContain("user_id bigint NOT NULL");
    expect(sql).toContain("FOREIGN KEY (user_id) REFERENCES users (id)");
    expect(sql).toContain("ON UPDATE CURRENT_TIMESTAMP");
    expect(sentencias).toHaveLength(2);
  });

  it("una referencia a una tabla que no existe, o una tabla repetida, no se genera", () => {
    expect(() => migracionCrear("posts", leerCampos(["author:references"]), { mysql: false, tablas: [users] })).toThrow(/Author/);
    expect(() => migracionCrear("users", leerCampos(["name"]), { mysql: false, tablas: [users] })).toThrow(/ya existe|already exists/);
  });
});

describe("migraciones con fecha", () => {
  it("el sello sigue al último, aunque sea del mismo segundo", () => {
    const ahora = new Date(Date.UTC(2026, 11, 1, 15, 45, 0));
    expect(selloLibre(["0001_init.sql"], ahora)).toBe("20261201154500");
    expect(selloLibre(["20261201154500_create_posts.sql"], ahora)).toBe("20261201154501");
  });

  it("versión y nombre", () => {
    expect(partesMigracion("db/migrations/20261201154500_create_posts.sql")).toEqual({ version: "20261201154500", nombre: "create_posts" });
    expect(partesMigracion("0001_init.sql")).toEqual({ version: "0001", nombre: "init" });
  });
});

describe("sentenciasDe", () => {
  it("separa por ; fuera de comillas, comentarios y $$", () => {
    const sql = `-- a; b\nCREATE TABLE a (x text DEFAULT ';');\nCREATE FUNCTION f() RETURNS void AS $$ BEGIN PERFORM 1; END $$ LANGUAGE plpgsql;\nALTER TABLE a ADD y int`;
    const s = sentenciasDe(sql);
    expect(s).toHaveLength(3);
    expect(s.map(resumenSentencia)).toEqual(["create_table(a)", expect.stringContaining("CREATE FUNCTION"), "change_table(a)"]);
  });
});
