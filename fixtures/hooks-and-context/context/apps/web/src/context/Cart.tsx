import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";

interface Cart {
  add(id: string): Promise<void>;
  clear(): void;
}

export const CartContext = createContext<Cart | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const add = useCallback(async (id: string) => {
    await fetch(`/api/cart/${id}`, { method: "POST" });
  }, []);
  const value = useMemo(
    () => ({
      add,
      clear: () => {
        fetch("/api/cart", { method: "DELETE" });
      },
    }),
    [add],
  );
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export const useCart = () => useContext(CartContext)!;
