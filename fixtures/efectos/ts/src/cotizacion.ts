import axios from "axios";

export async function cotizar(): Promise<number> {
  const r = await axios.get("https://cotizaciones.bancoejemplo.com/v1/latest");
  return r.data.valor;
}

export async function avisarPorSms(numero: string): Promise<void> {
  await axios.post(process.env.SMS_GATEWAY_URL!, { numero });
}
