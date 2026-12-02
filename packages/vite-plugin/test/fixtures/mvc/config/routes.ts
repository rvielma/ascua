import { routes } from "../../../../sitio-comun.js";

export default routes((r) => {
  r.root("items#index");
  r.resources("items", { only: ["show", "new", "create"] });
  r.get("/about", "pages#about");
});
