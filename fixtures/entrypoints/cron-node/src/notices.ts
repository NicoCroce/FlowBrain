export function notify() {
  return fetch("https://hooks.example.com/notice", { method: "POST" });
}

export function sendSummary() {
  return fetch("https://hooks.example.com/summary", { method: "POST" });
}
