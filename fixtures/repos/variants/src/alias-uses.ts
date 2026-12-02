import http from "@http/instance";

const ROUTES = {
  profile: "/profile",
} as const;

export async function profile() {
  return http.get(ROUTES.profile);
}
