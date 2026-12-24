/** What the OAuth endpoints share. Their only readers are programs. */

export function oauthJson(status: number, body: unknown): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export function oauthError(
  status: number,
  error: string,
  description: string,
): Response {
  return oauthJson(status, { error, error_description: description });
}

/**
 * A body from somebody who has proved nothing yet, so it is read with a
 * ceiling on it. Null when it goes over; real ones are a few hundred bytes.
 */
export async function readSmallBody(
  request: Request,
  limit = 16 * 1024,
): Promise<string | null> {
  if (request.body === null) return "";
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  // Leaving the loop early cancels the stream.
  for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > limit) return null;
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}
