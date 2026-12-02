/**
 * Lo que una ruta de `src/routes/` puede importar del sitio.
 */

import type { Children, Infer, StandardSchema } from "ascua";
import type { Cookies } from "ascua-security";

/**
 * Lo que lanza `load()` cuando lo pedido no existe: en desarrollo y en modo
 * `server`, el sitio responde con la página 404.
 */
export function notFound(): Error;

/**
 * Lo que los `_middleware.ts` dejan para `load()`, las acciones y los
 * layouts. Se amplía con los campos de cada sitio:
 *
 * ```ts
 * declare module "vite-plugin-ascua/site" {
 *   interface Locals {
 *     user?: { id: string; name: string };
 *   }
 * }
 * ```
 */
export interface Locals extends Record<string, unknown> {}

/** El segundo argumento de `load()`. En el build de un sitio estático llega vacío. */
export interface LoadContext {
  url: URL;
  request: Request;
  /** Las cookies de la petición; lo que se escriba va en la respuesta. */
  cookies: Cookies;
  /** Lo que dejaron los middlewares. */
  locals: Locals;
}

/** Lo que recibe un `_middleware.ts`. */
export interface MiddlewareContext<P = Record<string, string>> {
  url: URL;
  request: Request;
  /** Los parámetros de la ruta que se pidió. */
  params: P;
  cookies: Cookies;
  /** Para `load()`, las acciones y los layouts de las rutas de su carpeta. */
  locals: Locals;
  /** Añade cabeceras a la respuesta, sea cual sea: la página, una redirección, un error. */
  setHeaders(headers: Record<string, string>): void;
  /**
   * Corre lo de dentro —los middlewares interiores, la acción, `load()`, la
   * página— y da su respuesta. Se puede cambiar y devolver, o devolver otra.
   */
  next(): Promise<Response>;
}

/**
 * El `export default` de un `_middleware.ts`: corre antes que las acciones y
 * que `load()` en todas las rutas de su carpeta y de las de dentro, del de
 * fuera al de dentro. Para cortar, lanza —o devuelve— `redirect()`, lanza
 * `notFound()` o devuelve una `Response`. Para envolver, `await next()`.
 */
export type Middleware<P = Record<string, string>> = (context: MiddlewareContext<P>) => unknown;

/** Lo que recibe un `_layout.ts`. */
export interface LayoutProps {
  /** La ruta pedida, sin la `base`. */
  path: string;
  params: Record<string, string>;
  /** Lo que dejaron los middlewares; vacío en un sitio estático. */
  locals: Locals;
  /** Mete la página —o el layout de dentro— en `parent`. */
  children: Children;
}

/** Lo que recibe una acción. */
export interface ActionContext<P = Record<string, string>> {
  /** Los parámetros de la ruta: `{ id }` en `pedidos/[id].ts`. */
  params: P;
  url: URL;
  request: Request;
  cookies: Cookies;
  /** Lo que dejaron los middlewares. */
  locals: Locals;
  /** Lo que mandó el formulario. */
  formData: FormData;
}

/**
 * Las acciones de una ruta: reciben los `POST` de sus formularios. `default`
 * atiende `<form method="post">`; las demás, `action="?/nombre"`.
 */
export type Actions<P = Record<string, string>> = Record<string, (context: ActionContext<P>) => unknown>;

/** Lo que recibe un método propio de la ruta: `GET`, `PUT`, `DELETE`… */
export interface RequestContext<P = Record<string, string>> {
  /** Los parámetros de la ruta: `{ id }` en `api/[id].ts`. */
  params: P;
  url: URL;
  request: Request;
  cookies: Cookies;
  /** Lo que dejaron los middlewares. */
  locals: Locals;
}

/**
 * Un método propio de la ruta, como en Fresh: `export const PUT:
 * RequestHandler = async ({ request }) => Response.json(…)`. Responde antes
 * que la página o las acciones; los métodos que no lee la ruta dan un 405.
 * Puede lanzar `redirect()` o `notFound()`. Necesita servidor.
 */
export type RequestHandler<P = Record<string, string>> = (context: RequestContext<P>) => Response | Promise<Response>;

/** Lo que recibe `500.ts`, la página de un error que nadie capturó. */
export interface ErrorPageProps {
  /** Lo que se lanzó. Decide la página qué enseñar: en producción, mejor poco. */
  error: unknown;
}

/**
 * Manda al navegador a otra página. Por defecto un 303: la pide con GET y
 * recargar no reenvía el formulario. Una acción lo devuelve o lo lanza;
 * `load()`, con servidor, lo lanza.
 */
export function redirect(location: string, status?: 301 | 302 | 303 | 307 | 308): Error;

/** Lo que devuelve `fail`. */
export interface Failure<D> {
  readonly ascuaFallo: true;
  readonly status: number;
  readonly data: D;
}

/** Lo enviado no vale: la página se pinta con `status` y `data` en la prop `form`. */
export function fail<D>(status: number, data: D): Failure<D>;

/** El resultado de `validate`. */
export type FormResult<S extends StandardSchema> =
  | { ok: true; data: Infer<S> }
  | {
      ok: false;
      /** El primer mensaje de cada campo; `""` para lo que no es de ninguno. */
      errors: Partial<Record<string, string>>;
      /** Lo que se escribió, para volver a llenar el formulario. Sin archivos ni contraseñas. */
      values: Partial<Record<string, string | string[]>>;
    };

/** Valida un formulario con un esquema de Standard Schema: los de `fields`, Zod, Valibot… */
export function validate<S extends StandardSchema>(schema: S, form: FormData | URLSearchParams | Record<string, unknown>): Promise<FormResult<S>>;

/** Los campos de un formulario como objeto. Un nombre repetido da una lista. */
export function formValues(form: FormData | URLSearchParams | Record<string, unknown>): Record<string, FormDataEntryValue | FormDataEntryValue[]>;

interface Message {
  /** Reemplaza el mensaje de error. */
  message?: string;
}

/** Esquemas para lo que llega de un formulario, que siempre es texto. */
export declare const field: {
  /** Texto, sin los espacios de los extremos. Obligatorio salvo `min: 0`. */
  text(options?: { min?: number; max?: number; pattern?: RegExp; trim?: boolean } & Message): StandardSchema<string>;
  /** Un correo. Obligatorio. */
  email(options?: Message): StandardSchema<string>;
  /** Un número; acepta coma decimal. Obligatorio. */
  number(options?: { min?: number; max?: number; integer?: boolean } & Message): StandardSchema<number>;
  /** Una casilla: `true` si llegó. */
  checkbox(): StandardSchema<boolean>;
  /** Uno de los valores dados. */
  choice<const T extends string>(options: readonly T[], extra?: Message): StandardSchema<T>;
  /** Vacío o ausente es `undefined`. */
  optional<T>(inner: StandardSchema<T>): StandardSchema<T | undefined>;
};

type Shape = Record<string, StandardSchema>;
type Optional<F extends Shape> = { [K in keyof F]: undefined extends Infer<F[K]> ? K : never }[keyof F];
type Flat<T> = { [K in keyof T]: T[K] } & {};

/** Un objeto de campos que junta los errores de todos. */
export function fields<F extends Shape>(
  shape: F,
): StandardSchema<
  Flat<{ [K in Exclude<keyof F, Optional<F>>]: Infer<F[K]> } & { [K in Optional<F>]?: Infer<F[K]> }>
>;

/** Una acción que lee: lo que en una ruta de `src/routes` son `title`, `load` y `default`. */
export interface Page<D = any, P = Record<string, string>> {
  title?: string | ((props: P & { data: D }) => string);
  description?: string | ((props: P & { data: D }) => string);
  load?: (params: P, context: LoadContext) => D | Promise<D>;
  view: (props: P & { data: D; form?: any }) => unknown;
}

/** Las acciones de un controlador de `app/controllers`. */
export type Controller = Record<string, Page<any, any> | ((context: ActionContext<any>) => unknown)>;

/** Comprueba la forma de un controlador; devuelve lo mismo. */
export function controller<C extends Controller>(actions: C): C;

/** Lo que `config/routes.ts` puede declarar. */
export interface Router {
  /** `GET /` → `controller#action`. */
  root(to: string): void;
  get(path: string, to: string): void;
  /** Un formulario a `path`; `as` es el nombre de la acción (`?/as`). */
  post(path: string, to: string, options?: { as?: string }): void;
  /** Las siete de Rails: index, new, create, show, destroy, edit, update. `grid` agrega /grid. */
  resources(name: string, options?: { only?: string[]; except?: string[]; controller?: string; grid?: boolean }): void;
  /** `/admin/...` con controladores en `app/controllers/admin/`. */
  namespace(name: string, routes: (r: Router) => void): void;
}

export interface RouteEntry {
  verb: "GET" | "POST";
  path: string;
  controller: string;
  action: string;
  name?: string;
}

/** `config/routes.ts`: `export default routes((r) => { r.resources("posts"); })`. */
export function routes(define: (r: Router) => void): RouteEntry[];
