export class PaymentsRepository {
  save(amount: number): Promise<number> {
    return Promise.resolve(amount);
  }

  revert(amount: number): Promise<void> {
    return Promise.resolve();
  }
}
