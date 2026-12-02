const base = process.env.API_URL;

export const user = (id: string) => fetch(`${base}/users/${id}`);
export const enter = () => fetch(`${base}/login`, { method: "POST" });
