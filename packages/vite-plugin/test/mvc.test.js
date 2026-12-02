/**
 * MVC: `config/routes.ts` con controladores en `app/controllers`, el layout
 * de `app/views/layouts/application.ts`, junto a las rutas de `src/routes`.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "vite";

import { routes } from "../sitio-comun.js";
import { rutasDeLista } from "../sitio.js";

const PROYECTO = new URL("./fixtures/mvc/", import.meta.url).pathname;

describe("routes()", () => {
  it("resources da las siete de Rails, con la forma de los formularios de Ascua", () => {
    const lista = routes((r) => r.resources("posts"));
    expect(lista.map((e) => `${e.verb} ${e.path} ${e.action}${e.name ? `?/${e.name}` : ""}`)).toEqual([
      "GET /posts index",
      "GET /posts/new new",
      "POST /posts/new create?/default",
      "GET /posts/:id show",
      "POST /posts/:id destroy?/destroy",
      "GET /posts/:id/edit edit",
      "POST /posts/:id/edit update?/default",
    ]);
  });

  it("only, except, root, namespace y grid", () => {
    const lista = routes((r) => {
      r.root("pages#home");
      r.resources("tags", { only: ["index"] });
      r.resources("notes", { except: ["edit", "update", "destroy", "show", "new", "create"], grid: true });
      r.namespace("admin", (a) => a.get("/stats", "stats#show"));
    });
    expect(lista).toEqual([
      { verb: "GET", path: "/", controller: "pages", action: "home" },
      { verb: "GET", path: "/tags", controller: "tags", action: "index" },
      { verb: "GET", path: "/notes", controller: "notes", action: "index" },
      { verb: "GET", path: "/notes/grid", controller: "notes", action: "grid" },
      { verb: "POST", path: "/notes/grid", controller: "notes", action: "saveGrid", name: "default" },
      { verb: "GET", path: "/admin/stats", controller: "admin/stats", action: "show" },
    ]);
  });

  it("un destino que no es controlador#acción es un error", () => {
    expect(() => routes((r) => r.get("/x", "pages"))).toThrow(/controller#action/);
  });

  it("un controlador que no existe no tumba la tabla: queda su ruta", () => {
    const [ruta] = rutasDeLista(routes((r) => r.root("nope#home")), PROYECTO);
    expect(ruta.segmentos).toEqual([]);
    expect(ruta.mvc).toBe("nope#home");
  });
});

describe("MVC en desarrollo", () => {
  let servidor;
  let origen;

  beforeAll(async () => {
    servidor = await createServer({ root: PROYECTO, logLevel: "silent", server: { port: 0 } });
    await servidor.listen();
    origen = `http://localhost:${servidor.httpServer.address().port}`;
  });
  afterAll(() => servidor?.close());

  it("la raíz va a su acción, dentro del layout application", async () => {
    const html = await (await fetch(`${origen}/`)).text();
    expect(html).toContain("<title>Items</title>");
    expect(html).toMatch(/class="application"[\s\S]*Index of items/);
  });

  it("los parámetros llegan a load() y a title", async () => {
    const html = await (await fetch(`${origen}/items/7`)).text();
    expect(html).toContain("<title>Item 7</title>");
    expect(html).toContain("Item number 7");
  });

  it("el POST va a la acción del controlador", async () => {
    const mal = await fetch(`${origen}/items/new`, { method: "POST", body: new URLSearchParams({ name: "" }), redirect: "manual" });
    expect(mal.status).toBe(400);
    expect(await mal.text()).toContain("New item invalid");
    const bien = await fetch(`${origen}/items/new`, { method: "POST", body: new URLSearchParams({ name: "lamp" }), redirect: "manual" });
    expect(bien.status).toBe(303);
    expect(bien.headers.get("location")).toBe("/items/lamp");
  });

  it("las rutas de src/routes siguen, con el mismo layout", async () => {
    expect(await (await fetch(`${origen}/hello`)).text()).toMatch(/class="application"[\s\S]*File route/);
  });

  it("un controlador que no existe falla solo en su ruta, y dice cuál", async () => {
    const respuesta = await fetch(`${origen}/about`);
    expect(respuesta.status).toBe(500);
    expect(await respuesta.text()).toContain("app/controllers/pages_controller.ts");
  });
});
