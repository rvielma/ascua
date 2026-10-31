# ascua-scaffold

De una tabla a un recurso completo de [Ascua](https://ascua.gitweave.run):
lista paginada, alta, edición y baja, con el formulario validado en el
servidor. Un comando, como en Rails o Django, pero con SQL de verdad: lee el
esquema de tus migraciones con [brasa](https://www.npmjs.com/package/brasa-sql).

```sh
stil add -D ascua-scaffold brasa-sql   # o npm i -D ascua-scaffold brasa-sql
stil add pg                            # o mysql2, con "dialect": "mysql"
stil exec ascua-scaffold products      # o npx ascua-scaffold products
```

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
- **Formularios de HTML**, sin islas: funcionan sin una línea de JavaScript.
  Un error de validación vuelve a la página con un 400, cada mensaje bajo su
  campo y lo escrito en su sitio. Un `UNIQUE` repetido, con un 409 y el error
  bajo esa columna, no con un 500.
- **La clave de la URL se valida** antes de llegar a la base: `/products/abc`
  es un 404. Un `bigint` entra como texto, para no perder precisión.

Lo que el formulario no sabe editar (JSON, binarios, arreglos) y las columnas
`created_at` o `updated_at` con `DEFAULT` quedan fuera. Si una columna así es
obligatoria y no tiene `DEFAULT`, el comando lo dice y no genera nada.

Lo generado es tuyo: no se vuelve a generar. Con `--force` se reescribe
encima.

## Requisitos

- Un sitio con servidor: `ascua({ site: { mode: "server" } })` en
  `vite.config.ts` (`create-ascua --template server`).
- `brasa.json` y las migraciones de brasa (`brasa init`).
- Una tabla con clave primaria de una sola columna: entero, texto o uuid. Si
  es `serial` o tiene `DEFAULT`, la pone la base; si no, se pide al crear y
  no se cambia al editar.
- La conexión sale de `DATABASE_URL`.

## Opciones

```text
ascua-scaffold <tabla> [--config brasa.json] [--force]
```

## Licencia

MIT o Apache-2.0, a elección.
