import { CancelarPago } from "../usecases/CancelarPago.js";
import { ReembolsarPago } from "../usecases/ReembolsarPago.js";
import { ejecutar, type CasoDeUso } from "../usecases/ejecutor.js";

type Operacion = CasoDeUso<{ id: string; motivo: string }, void>;

export class PagosServicio {
  constructor(
    private readonly _reembolsar: ReembolsarPago,
    private readonly _cancelar: CancelarPago,
  ) {}

  reembolsar(id: string, motivo: string) {
    return ejecutar({ caso: this._reembolsar, entrada: { id, motivo } });
  }

  cancelar(id: string, motivo: string) {
    return ejecutar({ caso: this._cancelar, entrada: { id, motivo } });
  }

  /** La operación se elige en tiempo de ejecución: el índice no puede saber cuál corre. */
  operar(accion: string, id: string, operaciones: Record<string, Operacion>) {
    const operacion: Operacion = operaciones[accion]!;
    return operacion.execute({ id, motivo: accion });
  }
}

export const pagos = new PagosServicio(new ReembolsarPago(), new CancelarPago());
