import { ErrorsAdapter, Audit } from "./errors";
import { PaymentsRepository } from "./repository";

const errors = new ErrorsAdapter();
const audit = new Audit();
const repo = new PaymentsRepository();

export class PaymentsService {
  async charge(amount: number): Promise<number> {
    audit.register("charge");
    try {
      return await repo.save(amount);
    } catch (e) {
      await repo.revert(amount);
      throw errors.adapt(e);
    } finally {
      audit.register("fin");
    }
  }

  notify(amount: number): void {
    repo.save(amount).catch((e) => audit.registerFailure(String(e)));
    repo.save(amount).then(() => audit.register("ok"), () => audit.registerFailure("rejected"));
    listen({ onError: (e) => audit.registerFailure(String(e)) });
  }
}

function listen(options: { onError: (e: unknown) => void }): void {}

const service = new PaymentsService();

export async function charge(req: any, res: any) {
  res.json(await service.charge(req.body.amount));
}
