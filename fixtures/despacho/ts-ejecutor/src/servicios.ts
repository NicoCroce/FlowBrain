import { ArchivarPedido } from "./bus.js";
import { CrearPedido } from "./casos/CrearPedido.js";
import { CerrarSesion } from "./casos/CerrarSesion.js";
import { Auditar } from "./casos/Auditar.js";
import { conLog, correr, ejecutar, type CasoDeUso } from "./ejecutor.js";

export class PedidosServicio {
  constructor(
    private readonly _crear: CrearPedido,
    private readonly _cerrar: CerrarSesion,
    private readonly bus: any,
  ) {}

  crear(id: string) {
    return ejecutar({ caso: this._crear, entrada: { id } });
  }

  cerrar(id: string) {
    return correr(this._cerrar, { id });
  }

  auditar(evento: string) {
    return conLog(new Auditar(), { evento });
  }

  archivar(id: string) {
    return this.bus.execute(new ArchivarPedido(id));
  }

  porTipo(tipo: string, casos: Record<string, CasoDeUso<{ id: string }, void>>) {
    const caso: CasoDeUso<{ id: string }, void> = casos[tipo]!;
    return caso.execute({ id: tipo });
  }
}

export const servicio = new PedidosServicio(new CrearPedido(), new CerrarSesion(), null);
