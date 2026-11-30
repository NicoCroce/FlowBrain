export class Usuario {
  guardar() {
    return 1;
  }
  auditar() {
    return 2;
  }
}
export class Repo {
  async buscar(): Promise<Usuario> {
    return new Usuario();
  }
  async todos(): Promise<Usuario[]> {
    return [new Usuario()];
  }
  porId(): Map<string, Usuario> {
    return new Map();
  }
}
