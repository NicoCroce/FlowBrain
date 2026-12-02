import { router } from "expo-router";

async function load(id: string) {
  const r = await fetch(`/api/products/${id}`);
  return r.json();
}

export default function Product() {
  load("1");
  const volver = () => router.push("/profile");
  return null;
}
