# ascua-scaffold

Los generadores de [Ascua](https://ascua.gitweave.run), como en Rails: una
tabla nueva y su recurso completo —lista paginada, alta, edición y baja, con
el formulario validado en el servidor— en un comando, con SQL de verdad
debajo gracias a [brasa](https://www.npmjs.com/package/brasa-sql).

```sh
stil dlx ascua-scaffold new blog       # o npx ascua-scaffold new blog; -d mysql para MySQL
cd blog
createdb blog_development              # la base de .env
```

`ascua new` deja un sitio con servidor (la plantilla `server` de
[create-ascua](https://www.npmjs.com/package/create-ascua)) y la base lista:
`brasa.json`, `db/`, `pg` o `mysql2`, brasa-sql, ascua-scaffold y un `.env`
con `DATABASE_URL`, fuera del control de versiones. En un sitio que ya existe:
`stil add -D ascua-scaffold brasa-sql` y `stil add pg`.

```text
$ stil exec ascua g scaffold Post title:string! body:text published:boolean user:references
      invoke  model
      create    db/migrations/20261201154500_create_posts.sql
      create    db/queries/posts.sql
      create    app/models/post.ts
      update    src/db.ts
      invoke  resource_route
       route    r.resources("posts");
      invoke  scaffold_controller
      create    app/controllers/posts_controller.ts
      invoke  views
      create    app/views/posts/index.ts
      create    app/views/posts/show.ts
      create    app/views/posts/new.ts
      create    app/views/posts/edit.ts
      create    app/views/posts/_form.ts
      invoke  grid
      create    src/routes/posts/grid.ts
      create    src/resources/grid.ts
      invoke  database
      create    src/pool.ts

$ stil exec ascua db:migrate
== 20261201154500 create_posts: migrating =====================================
-- create_table(posts)
-- add_index(posts, user_id)
   -> 0.0211s
== 20261201154500 create_posts: migrated (0.0211s) ============================
```

Con `DATABASE_URL` apuntando a la base (o en `.env`, que `src/pool.ts` lee en
desarrollo), `/posts` ya funciona. En un proyecto de `ascua new` sale como en
Rails —modelo, `config/routes.ts`, controlador y vistas—; en un sitio sin
`config/routes.ts`, las mismas páginas van a `src/routes/posts/`.
Antes de escribir nada, brasa compila la migración y las consultas nuevas: si
algo no cuadra, el comando lo dice y no deja archivos a medias.

## Los comandos

```text
ascua new <nombre> [-d postgres|mysql]    un proyecto MVC con su base (--skip-database)
ascua server                              el servidor de desarrollo, como rails server
ascua routes                              cada URL con su controlador#acción
ascua g controller <Nombre> [acción...]   un controlador, sus vistas y sus rutas
ascua g island <Nombre> [prop:tipo...]    un componente interactivo
ascua g component <Nombre> [prop:tipo...] un componente de servidor
ascua g layout|middleware [carpeta]       el marco o el middleware de una carpeta
ascua g page <ruta>                       una página suelta en src/routes
ascua g scaffold <Modelo> campo:tipo...   la tabla nueva y su recurso
ascua g scaffold <tabla>                  el recurso de una tabla que ya existe
ascua g model <Modelo> campo:tipo...      solo la migración
ascua g migration <nombre>                una migración vacía, con fecha
ascua g admin                             todas las tablas bajo /admin
ascua db:migrate                          aplica las migraciones pendientes
```

`Post` da la tabla `posts`; `BlogPost`, `blog_posts`. Las migraciones llevan
la fecha en UTC (`20261201154500_create_posts.sql`) y se ordenan después de
las numeradas (`0001_init.sql`).

### Los campos

| Tipo | Postgres | MySQL |
|---|---|---|
| `string` | `text` | `varchar(255)` |
| `string{80}` | `varchar(80)` | `varchar(80)` |
| `text` | `text` | `text` |
| `integer`, `bigint` | `integer`, `bigint` | `int`, `bigint` |
| `float` | `double precision` | `double` |
| `decimal{10,2}` | `numeric(10, 2)` | `decimal(10, 2)` |
| `boolean` | `boolean NOT NULL DEFAULT false` | igual |
| `date`, `time` | `date`, `time` | `date`, `time` |
| `datetime` | `timestamptz` | `datetime` |
| `uuid` | `uuid` | `char(36)` |
| `json` | `jsonb` | `json` |
| `user:references` | `user_id`, con clave foránea a `users` | igual |

- Sin tipo es `string`. Como en Rails, las columnas aceptan `NULL` salvo que
  lleven `!`: `title:string!`.
- `:uniq` la hace única y `:index` le pone un índice: `sku:string!:uniq`.
- Una referencia es obligatoria, lleva índice y toma el tipo de la clave a la
  que apunta. La tabla tiene que existir antes.
- Cada tabla lleva `id`, `created_at` y `updated_at`; la consulta de editar
  pone `updated_at` (en MySQL lo hace `ON UPDATE`).
- Las llaves de `decimal{10,2}` van entre comillas en zsh y bash:
  `'price:decimal{10,2}'`.

### db:migrate

Usa el mismo `migrate()` que genera brasa y que `src/pool.ts` corre al
arrancar: la misma tabla `brasa_migrations`, los mismos hashes. Lo que agrega
es correrlo a mano y contar qué hizo. Necesita Node 22.6 o más nuevo y toma la
conexión de `DATABASE_URL`, o de `.env`.

## Desde una tabla que ya existe

`ascua g scaffold products` (o `ascua-scaffold products`, el nombre de
antes) parte de una tabla escrita a mano en las migraciones.

Con esta migración:

```sql
CREATE TYPE category AS ENUM ('tools', 'books', 'garden');

CREATE TABLE products (
  id serial PRIMARY KEY,
  sku text NOT NULL UNIQUE,
  name text NOT NULL,
  description text,
  price numeric(10, 2) NOT NULL,
  active boolean NOT NULL DEFAULT true,
  category category NOT NULL DEFAULT 'tools',
  released_on date,
  created_at timestamptz NOT NULL DEFAULT now()
);
```

escribe:

```text
db/queries/products.sql         ListProducts, GetProduct, CreateProduct, UpdateProduct, DeleteProduct
src/resources/products.ts       el esquema del formulario, sus campos y las conversiones
src/routes/products/index.ts    /products, de 50 en 50
src/routes/products/new.ts      /products/new
src/routes/products/[id].ts     /products/:id, editar y borrar (?/delete)
src/routes/products/grid.ts     /products/grid, todas las filas editables a la vez
src/resources/grid.ts           leer lo que manda una grilla (uno para todo el sitio)
src/pool.ts                     el pool, con las migraciones aplicadas una vez (si no existe)
```

y vuelve a generar el módulo de brasa con las consultas nuevas.

## Qué genera

- **Consultas en SQL**, en un archivo tuyo: cámbialas como quieras (un
  `WHERE`, otro orden, un `JOIN`) y `brasa generate` revisa que sigan
  valiendo. Llevan parámetros `:nombre`, que sirven en Postgres y en MySQL.
- **Un formulario por columna**, según su tipo: `field.number` para números,
  `field.checkbox` para booleanos, un `<select>` con `field.choice` para un
  enum, `type="date"` para fechas, `field.email` para una columna que se
  llame `email`, `<textarea>` para `description`, `body` o `notes`. Lo
  nullable es opcional y vacío se guarda como `NULL`.
- **Relaciones**: una columna con clave foránea (`category_id integer
  REFERENCES categories`) se elige de un `<select>` con las filas de la otra
  tabla, por su nombre —la columna `name`, `title`, `email`… que tenga—, y la
  lista muestra ese nombre en vez del número. Las opciones salen de una
  consulta generada, `ProductCategoryIdOptions`, que puedes cambiar.
- **Formularios de HTML**, sin islas: funcionan sin una línea de JavaScript.
  Un error de validación vuelve a la página con un 400, cada mensaje bajo su
  campo y lo escrito en su sitio.
- **Lo que la base rechaza vuelve al formulario** con un 409, no con un 500:
  un `UNIQUE` repetido («Already taken.»), una clave foránea que no existe
  («Does not exist.») y borrar una fila que otras usan («Still used by other
  rows.»), con el error bajo su columna. En Postgres y en MySQL.
- **La clave de la URL se valida** antes de llegar a la base: `/products/abc`
  es un 404. Un `bigint` entra como texto, para no perder precisión.

Lo que el formulario no sabe editar (JSON, binarios, arreglos) y las columnas
`created_at` o `updated_at` con `DEFAULT` quedan fuera. Si una columna así es
obligatoria y no tiene `DEFAULT`, el comando lo dice y no genera nada.

Lo generado es tuyo: no se vuelve a generar. Con `--force` se reescribe
encima.

## Claves compuestas

Una tabla con `PRIMARY KEY (order_id, line)` lleva las partes en la URL,
separadas por coma: `/order-lines/5,2`. Cada parte se valida antes de ir a
la base, y una que falte o sobre es un 404.

Una **tabla puente** —`post_tags (post_id, tag_id)`, nada más que la
clave— se crea y se borra, sin edición ni grilla: el alta elige cada parte
de un `<select>` y la lista muestra los nombres.

## La grilla

`/products/grid` es la página entera editable, como una DataWindow de
PowerBuilder: una fila por registro y una celda por campo, de 50 en 50. Es
un `<form>` de HTML, así que también funciona sin JavaScript.

- Cada fila lleva los valores con que se mostró: al guardar, solo se
  escriben las filas que cambiaron.
- Cada fila cambiada se valida con el mismo esquema del formulario
  (`ProductForm`) y se guardan todas en una sola transacción
  (`transaction()` de brasa): si una falla, no se escribe ninguna, y el
  error aparece en su celda.
- Lo que la base rechaza —un `UNIQUE` repetido, una clave foránea que no
  existe— vuelve con un 409 y el error en esa fila.

## El admin

```sh
stil exec ascua-scaffold --admin
```

Genera todas las tablas a la vez bajo `/admin`, como el admin de Django:
lista, alta, edición y grilla de cada una, un panel en `/admin` y una barra
con las tablas.

- **Pide usuario y contraseña** (HTTP Basic): `ADMIN_PASSWORD` y
  `ADMIN_USER` («admin» por defecto). **Sin `ADMIN_PASSWORD`, `/admin` es un
  404**: nunca queda abierto por olvido. Va en `src/routes/admin/_middleware.ts`,
  para cambiarlo por el inicio de sesión del sitio (passkeys, una sesión)
  cuando lo tenga.
- **Reutiliza lo que hay**: una tabla que ya tiene sus consultas y su
  `src/resources/<tabla>.ts` —de un `ascua-scaffold <tabla>` anterior— los
  conserva y solo recibe sus páginas del admin.
- **Lo que no puede generar lo salta y dice por qué**: vistas, columnas
  obligatorias que el formulario no sabe editar, una clave compuesta con
  `AUTO_INCREMENT` en MySQL. El panel las lista.
- **Se puede volver a correr**: tras una migración nueva, agrega las tablas
  nuevas y deja como están las que ya tenían página. `--force` las reescribe
  todas.

## Requisitos

- Un sitio con servidor: `ascua({ site: { mode: "server" } })` en
  `vite.config.ts` (`create-ascua --template server`).
- `brasa.json` y las migraciones de brasa (`brasa init`). Las relaciones
  piden brasa-sql 0.2.0 o más nuevo, que describe las claves foráneas.
- Una tabla con clave primaria de entero, texto o uuid, de una columna o
  compuesta. Lo que tenga `serial` o `DEFAULT` lo pone la base; lo demás se
  pide al crear y no se cambia al editar.
- La conexión sale de `DATABASE_URL`.

## Opciones

```text
ascua <comando> [--config brasa.json] [--force]
ascua-scaffold <tabla> [--config brasa.json] [--force]
ascua-scaffold --admin [--config brasa.json] [--force]
```

## Licencia

MIT o Apache-2.0, a elección.
