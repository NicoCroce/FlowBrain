export class AdaptadorDeErrores {
  adaptar(e: unknown): Error {
    return new Error(this.codigo(e));
  }

  codigo(e: unknown): string {
    return String(e);
  }
}

export class Auditoria {
  registrarFalla(motivo: string): void {
    console.error(motivo);
  }

  registrar(evento: string): void {
    console.log(evento);
  }
}
