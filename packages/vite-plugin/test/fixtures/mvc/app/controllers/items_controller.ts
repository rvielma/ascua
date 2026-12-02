import { controller, fail, field, fields, redirect, validate } from "vite-plugin-ascua/site";

import { Show } from "../views/items/show.js";

const Item = fields({ name: field.text() });

export default controller({
  index: { title: "Items", view: () => view`<p>Index of items</p>` },
  show: {
    title: ({ id }: { id: string }) => `Item ${id}`,
    load: async ({ id }: { id: string }) => ({ id }),
    view: Show,
  },
  new: { title: "New item", view: ({ form }: { form?: any }) => view`<p>New item ${form?.ok === false ? "invalid" : ""}</p>` },
  async create({ formData }: any) {
    const r = await validate(Item, formData);
    if (!r.ok) return fail(400, r);
    throw redirect(`/items/${r.data.name}`);
  },
});
