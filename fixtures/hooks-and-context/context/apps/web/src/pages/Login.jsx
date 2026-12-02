import { useSession } from "../context/SessionProvider";

export function Login() {
  const { enter, reload } = useSession();
  return (
    <form onSubmit={() => enter({ user: "a" })}>
      <button onClick={() => reload()} />
    </form>
  );
}
