import { expect, it } from "vitest";

import { analizar, nombres } from "../generate.js";
import { controladorMvc, rutasDe } from "../generators.js";
import { archivosMvc, conRuta } from "../mvc.js";

const col = (name, sqlType, kind, extra = {}) => ({ name, sqlType, kind, array: false, nullable: false, hasDefault: false, generated: false, ...extra });
const users = { name: "users", view: false, primaryKey: ["id"], columns: [col("id", "int4", "integer", { hasDefault: true }), col("name", "text", "text")] };
const posts = {
  name: "posts",
  view: false,
  primaryKey: ["id"],
  columns: [
    col("id", "int4", "integer", { hasDefault: true }),
    col("title", "text", "text"),
    col("body", "text", "text", { nullable: true }),
    col("user_id", "int4", "integer", { references: { table: "users", column: "id" } }),
    col("created_at", "timestamptz", "datetime", { hasDefault: true }),
    col("updated_at", "timestamptz", "datetime", { hasDefault: true }),
  ],
};

const generar = (tabla) => archivosMvc(tabla, analizar(tabla, { mysql: false, tablas: [users, posts] }), nombres(tabla), { enums: new Set() });

it("scaffold MVC: modelo, controlador, cinco vistas y la ruta, como Rails", () => {
  const r = generar(posts);
  expect(Object.keys(r.archivos)).toEqual([
    "app/models/post.ts",
    "app/controllers/posts_controller.ts",
    "app/views/posts/index.ts",
    "app/views/posts/show.ts",
    "app/views/posts/new.ts",
    "app/views/posts/edit.ts",
    "app/views/posts/_form.ts",
  ]);
  expect(r.ruta).toBe('r.resources("posts");');
});

it("el modelo trae las validaciones y el acceso a los datos; _form, los campos", () => {
  const r = generar(posts);
  const modelo = r.archivos["app/models/post.ts"];
  expect(modelo).toContain("export const PostForm = fields(shape);");
  expect(modelo).toMatch(/export const Post = \{[\s\S]*async page\([\s\S]*async find\([\s\S]*async create\([\s\S]*async update\([\s\S]*async destroy\(/);
  expect(modelo).not.toContain("function PostFields");
  expect(r.archivos["app/views/posts/_form.ts"]).toContain("export function PostFields(");
});

it("el controlador tiene las siete acciones y usa el modelo", () => {
  const c = generar(posts).archivos["app/controllers/posts_controller.ts"];
  for (const accion of ["index:", "show:", "new:", "async create(", "edit:", "async update(", "async destroy("]) expect(c).toContain(accion);
  expect(c).toContain("await Post.create(result.data)");
  expect(c).toContain("return rejected(error, formData);");
});

it("una tabla puente no tiene edit ni update", () => {
  const tags = { name: "post_tags", view: false, primaryKey: ["post_id", "tag_id"], columns: [col("post_id", "int4", "integer"), col("tag_id", "int4", "integer")] };
  const r = generar(tags);
  expect(r.archivos["app/views/post-tags/edit.ts"]).toBeUndefined();
  expect(r.ruta).toBe('r.resources("post-tags", { except: ["edit", "update"] });');
});

it("conRuta agrega la línea antes del cierre, una sola vez", () => {
  const fuente = 'export default routes((r) => {\n  r.root("pages#home");\n});\n';
  const una = conRuta(fuente, 'r.resources("posts");');
  expect(una.fuente).toBe('export default routes((r) => {\n  r.root("pages#home");\n  r.resources("posts");\n});\n');
  expect(conRuta(una.fuente, 'r.resources("posts");').cambio).toBe(false);
});

it("g controller MVC: controlador, una vista por acción y sus rutas", () => {
  const r = controladorMvc("Admin/Reports", ["monthly", "yearly"]);
  expect(Object.keys(r.archivos)).toEqual(["app/controllers/admin/reports_controller.ts", "app/views/admin/reports/monthly.ts", "app/views/admin/reports/yearly.ts"]);
  expect(r.archivos["app/controllers/admin/reports_controller.ts"]).toContain('import { Monthly } from "../../views/admin/reports/monthly.js";');
  expect(r.lineas).toEqual(['r.get("/admin/reports/monthly", "admin/reports#monthly");', 'r.get("/admin/reports/yearly", "admin/reports#yearly");']);
});

it("rutasDe lee src/routes como rails routes", () => {
  expect(rutasDe(["index.ts", "posts/[id].ts", "_layout.ts", "404.ts", "docs/[...rest].ts"]).map((r) => r.ruta)).toEqual(["/", "/docs/*rest", "/posts/:id"]);
});
