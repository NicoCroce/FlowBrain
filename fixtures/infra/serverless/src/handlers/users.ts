import { find } from "../repo";

export const list = async () => ({ statusCode: 200, body: JSON.stringify(await find()) });

export async function get(event: { pathParameters: { id: string } }) {
  return { statusCode: 200, body: event.pathParameters.id };
}

export const create = async () => ({ statusCode: 201, body: "" });

export const all = async () => ({ statusCode: 404, body: "" });
