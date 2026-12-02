export async function getServerSideProps({ params }: any) {
  const r = await fetch(`/api/orders/${params.id}`);
  return { props: { order: await r.json() } };
}

export default function ({ order }: any) {
  return <h1>{order.id}</h1>;
}
