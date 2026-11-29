import { AdaptadorDeErrores, Auditoria } from "./errores";
import { RepositorioDePagos } from "./repositorio";

const errores = new AdaptadorDeErrores();
const auditoria = new Auditoria();
const repo = new RepositorioDePagos();

export class ServicioDePagos {
  async cobrar(monto: number): Promise<number> {
    auditoria.registrar("cobro");
    try {
      return await repo.guardar(monto);
    } catch (e) {
      await repo.revertir(monto);
      throw errores.adaptar(e);
    } finally {
      auditoria.registrar("fin");
    }
  }

  avisar(monto: number): void {
    repo.guardar(monto).catch((e) => auditoria.registrarFalla(String(e)));
    repo.guardar(monto).then(() => auditoria.registrar("ok"), () => auditoria.registrarFalla("rechazado"));
    escuchar({ onError: (e) => auditoria.registrarFalla(String(e)) });
  }
}

function escuchar(opciones: { onError: (e: unknown) => void }): void {}

const servicio = new ServicioDePagos();

export async function cobrar(req: any, res: any) {
  res.json(await servicio.cobrar(req.body.monto));
}
