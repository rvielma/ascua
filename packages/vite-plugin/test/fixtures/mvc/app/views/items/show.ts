export function Show({ data }: { data: { id: string } }) {
  return view`<p>Item number ${data.id}</p>`;
}
