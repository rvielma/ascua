import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import { archivosBase, conBase, gestor, nuevo, urlDesarrollo } from "../new.js";

it("la base de desarrollo, como rails new", () => {
  expect(urlDesarrollo("blog", "postgres")).toBe("postgres://localhost/blog_development");
  expect(urlDesarrollo("my-blog", "mysql")).toBe("mysql://root@127.0.0.1:3306/my_blog_development");
});

it("el gestor sale del agente; stil si no se sabe", () => {
  expect(gestor("pnpm/10.0.0 node/24")).toBe("pnpm");
  expect(gestor("stil/0.2.15 darwin arm64")).toBe("stil");
  expect(gestor("")).toBe("stil");
});

it("package.json: ascua al día, el driver y los generadores", () => {
  const p = conBase({ dependencies: { ascua: "^0.5.0" }, devDependencies: { "vite-plugin-ascua": "^0.10.0" } }, "mysql", "0.7.0", { ascua: "0.7.3", "vite-plugin-ascua": "0.14.0" });
  expect(p.dependencies).toEqual({ ascua: "^0.7.3", mysql2: "^3.11.0" });
  expect(p.devDependencies).toMatchObject({ "vite-plugin-ascua": "^0.14.0", "ascua-scaffold": "^0.7.0", "brasa-sql": "^0.2.0" });
});

it("brasa.json con el dialecto y .env con la URL", () => {
  const a = archivosBase("blog", "postgres");
  expect(JSON.parse(a["brasa.json"]).dialect).toBe("postgres");
  expect(a[".env"]).toContain("DATABASE_URL=postgres://localhost/blog_development");
});

it("ascua new escribe el proyecto MVC con su base, sin instalar", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "ascua-new-")), "blog");
  const r = nuevo(dir, { instalar: false, git: false });
  expect(r.instalado).toBe(false);
  for (const f of ["brasa.json", ".env", "db/migrations/.keep", "vite.config.ts", "config/routes.ts", "app/controllers/pages_controller.ts", "app/views/pages/home.ts", "app/views/layouts/application.ts", "app/models/.keep", "src/routes/404.ts"]) {
    expect(existsSync(join(dir, f)), f).toBe(true);
  }
  // Lo de la plantilla que el esqueleto MVC reemplaza.
  for (const f of ["src/routes/index.ts", "src/routes/_layout.ts", "src/routes/contact.ts"]) expect(existsSync(join(dir, f)), f).toBe(false);
  expect(JSON.parse(readFileSync(join(dir, "tsconfig.json"), "utf8")).include).toEqual(expect.arrayContaining(["src", "app", "config"]));
  expect(readFileSync(join(dir, ".gitignore"), "utf8")).toContain(".env");
  expect(readFileSync(join(dir, "vite.config.ts"), "utf8")).toContain('mode: "server"');
  expect(() => nuevo(dir, { instalar: false, git: false })).toThrow();
  expect(() => nuevo(join(dir, "x"), { dialecto: "sqlite", instalar: false, git: false })).toThrow(/postgres o mysql|postgres or mysql/);
});

it("ascua new --skip-database: sin brasa ni .env", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "ascua-new-")), "site");
  nuevo(dir, { dialecto: null, instalar: false, git: false });
  expect(existsSync(join(dir, "config/routes.ts"))).toBe(true);
  for (const f of ["brasa.json", ".env", "db"]) expect(existsSync(join(dir, f)), f).toBe(false);
  const paquete = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  expect(paquete.dependencies.pg).toBeUndefined();
  expect(paquete.devDependencies["brasa-sql"]).toBeUndefined();
});
