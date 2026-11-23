export function retryAfterAt(value: string | null | undefined, now = Date.now()): number | undefined {
  const header = value?.trim();
  if (!header) return;
  const target = /^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header);
  if (Number.isSafeInteger(target) && target > now && target <= 8_640_000_000_000_000) return target;
}

export function temporaryHttpFailure(status: number): boolean {
  return [408, 425, 500, 502, 503, 504].includes(status);
}

export function networkCode(error: unknown): string | undefined {
  if (!(error instanceof Error) || typeof error.cause !== "object" || error.cause === null) return;
  const code = (error.cause as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

export function temporaryNetworkFailure(code?: string): boolean {
  return code !== undefined && ["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EAI_AGAIN", "ENOTFOUND",
    "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET"].includes(code);
}
