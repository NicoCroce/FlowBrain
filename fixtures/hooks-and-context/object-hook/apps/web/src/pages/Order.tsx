import { useOrders } from "../hooks/useOrders";
import { useOtp } from "../hooks/useOtp";

export function Order({ id }: { id: string }) {
  const orders = useOrders();
  const otp = useOtp();
  return (
    <div>
      <button onClick={() => orders.delete(id)} />
      <button onClick={() => otp.open()} />
      <button onClick={() => otp.resend()} />
    </div>
  );
}
