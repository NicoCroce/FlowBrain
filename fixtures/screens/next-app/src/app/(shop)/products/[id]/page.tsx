async function product(id: string) {
  const r = await fetch(`/api/products/${id}`);
  return r.json();
}

export default async function Product({ params }: any) {
  const p = await product(params.id);
  return <h1>{p.name}</h1>;
}
