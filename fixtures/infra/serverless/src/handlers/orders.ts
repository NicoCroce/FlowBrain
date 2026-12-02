export async function process(event: { Records: unknown[] }) {
  return event.Records.length;
}
