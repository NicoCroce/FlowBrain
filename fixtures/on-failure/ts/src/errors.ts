export class ErrorsAdapter {
  adapt(e: unknown): Error {
    return new Error(this.code(e));
  }

  code(e: unknown): string {
    return String(e);
  }
}

export class Audit {
  registerFailure(reason: string): void {
    console.error(reason);
  }

  register(event: string): void {
    console.log(event);
  }
}
