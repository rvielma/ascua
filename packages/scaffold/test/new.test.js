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

it("ascua new escribe el sitio con su base, sin instalar", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "ascua-new-")), "blog");
  const r = nuevo(dir, { instalar: false });
  expect(r.instalado).toBe(false);
  for (const f of ["brasa.json", ".env", "db/migrations/.keep", "vite.config.ts", "src/routes/index.ts"]) expect(existsSync(join(dir, f))).toBe(true);
  expect(readFileSync(join(dir, ".gitignore"), "utf8")).toContain(".env");
  expect(readFileSync(join(dir, "vite.config.ts"), "utf8")).toContain('mode: "server"');
  expect(() => nuevo(dir, { instalar: false })).toThrow();
  expect(() => nuevo(join(dir, "x"), { dialecto: "sqlite", instalar: false })).toThrow(/postgres o mysql|postgres or mysql/);
});
