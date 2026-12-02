export function deduct(id: string) {
  return fetch(`https://inventory.example.com/items/${id}`, { method: "DELETE" });
}
