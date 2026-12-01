/**
 * Escribe `versions.json` con las versiones de ascua y vite-plugin-ascua del
 * repositorio. Corre antes de empaquetar (`prepack`): `ascua new` pone las
 * que se publicaron junto con este paquete.
 */

import { writeFileSync } from "node:fs";

import { versionesDelRepositorio } from "../new.js";

writeFileSync(new URL("../versions.json", import.meta.url), `${JSON.stringify(versionesDelRepositorio(), null, 2)}\n`);
