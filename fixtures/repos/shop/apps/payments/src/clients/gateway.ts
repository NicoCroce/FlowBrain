export interface ChargeGateway {
  currency: string;
  amount: number;
  token: string;
}

export async function charge(payload: ChargeGateway): Promise<{ ok: boolean }> {
  const res = await fetch("https://api.gateway.example/v1/charges", { method: "POST", body: JSON.stringify(payload) });
  return { ok: res.ok };
}
