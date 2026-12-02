import axios from "axios";

export async function quote(): Promise<number> {
  const r = await axios.get("https://quotes.bancoejemplo.com/v1/latest");
  return r.data.value;
}

export async function notifyPorSms(number: string): Promise<void> {
  await axios.post(process.env.SMS_GATEWAY_URL!, { number });
}
