export const useOtp = () => {
  const open = () => fetch("/api/otp", { method: "POST" });
  const close = () => {};
  return { open, close };
};
