export const inputLimit = 128 * 1024;
export const outputLimit = 3 * 1024 * 1024;

export async function readJson(response: Response, limit = outputLimit): Promise<unknown> {
  if (!response.body || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) {
    await response.body?.cancel();
    throw Error();
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let length = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) throw Error();
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

// Only inspect profile_set conflicts. Never forward upstream error details.
export async function profileFull(response: Response): Promise<boolean> {
  if (response.status !== 409) return false;
  const body = await readJson(response, 256).catch(() => null);
  if (typeof body !== "object" || body === null || !("error" in body)) return false;
  return Object.keys(body).length === 1 && body.error === "full";
}
