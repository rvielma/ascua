# vite-plugin-ascua

Compila las plantillas de [Ascua](https://ascua.gitweave.run) dentro de Vite, y
entrega a Vite el CSS que el compilador extrae de los `<style>`.

```sh
stil add -D vite-plugin-ascua      # o npm install -D vite-plugin-ascua
```

```js
// vite.config.ts
import ascua from "vite-plugin-ascua";

export default {
  plugins: [ascua()],
};
```

Por defecto compila con el módulo **WebAssembly** de `ascua-compilador`, que
viene como dependencia: un artefacto para todas las plataformas, sin
`postinstall`. Con `ascua({ bin: "./target/release/ascuac" })` se usa un
ejecutable nativo, que es algo más rápido.

El plugin hace dos cosas y ninguna más: pasar cada archivo con plantillas por el
compilador, y registrar el CSS resultante como un módulo más para que Vite lo
inyecte en desarrollo y lo extraiga a un `.css` en el build. No toca la
reactividad, no empaqueta y no resuelve módulos.

## Sitios estáticos

```js
export default { plugins: [ascua({ site: true })] };
```

Cada archivo de `src/routes/` pasa a ser una página: `vite` la sirve en
desarrollo y `vite build` escribe un HTML por ruta en `dist/`, con sus estilos
dentro y, solo si tiene islas, el script que las hidrata y los módulos de las
islas que usa —una isla por archivo en `src/islands/`, y cada página descarga
solo las suyas—. Rutas con parámetros
(`[id].ts` con `paths()`), datos con `load()` —que la página recibe en la
prop `data`, o `notFound()` de `vite-plugin-ascua/site` para dar un 404—, un
layout común (`_layout.ts`), `title`, `description` y `head` por ruta,
`404.ts` y rutas que son archivos (`sitemap.xml.ts`). Las islas van en
`src/islands/`; las carpetas se cambian con `site: { routes, islands }` y el
esqueleto HTML con `site: { shell }`. Cada página lleva su
Content-Security-Policy en un `<meta>`, con el hash de sus scripts en línea.

Con `ascua({ site: { mode: "server" } })`, el build deja el cliente en
`dist/client/` y además `dist/server/index.mjs`, un servidor Node con todo
dentro que renderiza en cada petición: `node dist/server/index.mjs` lo
arranca —también con `bun` o `deno run -A`—, y el módulo exporta
`serve(puerto)` y `handle(peticion)`, que devuelve `{ status, type, headers,
body }` para montarlo en otro servidor —acepta la URL o un `Request`—. Al lado
queda `dist/server/worker.mjs`, el mismo sitio sin nada de Node: un
`fetch(request, env)` para Cloudflare Workers o un `workerd` propio.

Con servidor, una ruta recibe formularios exportando `actions`: un
`<form method="post">` de HTML, sin JavaScript, con `redirect`, `fail` y
`validate` de `vite-plugin-ascua/site` y esquemas `field` para lo que llega
como texto. Un `_middleware.ts` por carpeta corre antes de sus rutas: exige
una sesión, deja datos en `locals`, añade cabeceras o, con `await next()`,
envuelve la respuesta. Una ruta de API exporta un método por función
—`export const PUT: RequestHandler = async ({ request }) => Response.json(…)`—,
con `GET`, `POST`, `PUT`, `PATCH` o `DELETE`; lo que no exporta es un 405. Un
error que nadie captura pinta `src/routes/500.ts`, con el error en
`props.error`. Con `partials: true`, los enlaces internos navegan sin
recargar: solo cambian las regiones `data-partial`. Desde una isla, `enhance()` de `vite-plugin-ascua/form` envía
ese mismo formulario con `fetch` y muestra el resultado sin recargar. Y cada
página sale con la seguridad de
[`ascua-security`](../security): Content-Security-Policy con el hash de cada
script en línea, cabeceras seguras, cookies `HttpOnly` y firmadas con
`ASCUA_SECRET`, y las acciones solo aceptan formularios del mismo origen.
`site: { security }` lo ajusta. Guía en
[ascua.gitweave.run/docs/sitios](https://ascua.gitweave.run/docs/sitios/).

## Proyectos MVC

Con un `config/routes.ts`, las URLs van a acciones de controladores en
`app/controllers/`, como en Rails, junto a las rutas de `src/routes/`:

```ts
// config/routes.ts
import { routes } from "vite-plugin-ascua/site";

export default routes((r) => {
  r.root("pages#home");
  r.resources("posts"); // index, new/create, show/destroy, edit/update
});
```

```ts
// app/controllers/pages_controller.ts
import { controller } from "vite-plugin-ascua/site";

export default controller({
  home: { title: "Home", load: async () => ({}), view: () => view`<h1>Home</h1>` },
});
```

Cada acción que lee es `{ title, load, view }`; cada una que recibe un
formulario, una función como las de `actions`. El layout de todas es
`app/views/layouts/application.ts` si no hay `src/routes/_layout.ts`. El
comando `ascua` de [ascua-scaffold](https://www.npmjs.com/package/ascua-scaffold)
crea el proyecto y genera controladores, modelos y vistas.

## Licencia

MIT OR Apache-2.0
