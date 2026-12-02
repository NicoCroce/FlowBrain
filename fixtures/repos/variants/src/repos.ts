export async function list(db: any) {
  return db.client.findMany();
}
