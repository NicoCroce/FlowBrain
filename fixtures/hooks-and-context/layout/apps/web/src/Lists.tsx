export function Lists() {
  fetch("/api/lists");
  return <ol />;
}
