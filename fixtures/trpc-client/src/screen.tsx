import { useCancelOrder, useCreateOrder, useSearch } from "./hooks";

export function Screen({ rest }: { rest: any }) {
  const cancel = useCancelOrder();
  const { create } = useCreateOrder();
  const found = useSearch()({ text: "a" });
  const save = (sku: string, quantity: number) => create({ sku, quantity });
  const saveAgain = (sku: string) => create({ sku, ...rest });
  const drop = (id: number, reason: string) => cancel.mutate({ id, reason });
  const dropNow = (id: number) => cancel.mutateAsync({ id });
  return null;
}
