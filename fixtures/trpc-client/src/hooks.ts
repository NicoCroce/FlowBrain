import { Orders, client, trpc } from "./api";

export const useOrders = (search: string) => Orders.list.useQuery({ search, page: 1 });

export const useCancelOrder = () => {
  const utils = trpc.useUtils();
  return Orders.cancel.useMutation({ onSuccess: () => utils.orders.count.fetch() });
};

export const useCreateOrder = () => {
  const { mutate, isPending } = Orders.create.useMutation();
  const total: number = 3;
  return { create: mutate, isPending, total };
};

export const useOrderDetail = (id: number) => {
  const { data } = trpc.orders.detail.useQuery(id);
  return { order: data ?? null };
};

export const useSearch = () => Orders.search.useQuery;

export const ping = () => client.health.ping.query();
