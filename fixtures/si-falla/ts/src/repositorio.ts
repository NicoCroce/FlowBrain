export class RepositorioDePagos {
  guardar(monto: number): Promise<number> {
    return Promise.resolve(monto);
  }

  revertir(monto: number): Promise<void> {
    return Promise.resolve();
  }
}
