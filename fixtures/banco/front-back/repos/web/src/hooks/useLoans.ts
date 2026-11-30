import { useCallback, useEffect, useState } from "react";
import { getMyLoans, type Loan } from "../api";

export function useLoans(memberId: number): { loans: Loan[]; reload: () => void } {
  const [loans, setLoans] = useState<Loan[]>([]);
  const reload = useCallback(() => {
    getMyLoans(memberId).then(setLoans);
  }, [memberId]);
  useEffect(reload, [reload]);
  return { loans, reload };
}
