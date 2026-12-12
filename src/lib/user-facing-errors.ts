const INTERNAL_ERROR_PATTERNS = [
  /forbidden\s*\[\s*\d+\s*\]/i,
  /^(?:forbidden|unauthorized|access denied|bad gateway|internal server error)(?:\s|$)/i,
  /^Error:\s*/i,
  /\b(?:GET|POST|PUT|PATCH|DELETE)\s+\/(?:[\w.-]+\/?)+/i,
  /\b(?:PGRST\d+|SQLSTATE|23505|23503|42P01|42501)\b/i,
  /\b(?:row-level security|invalid JWT|expired JWT|JWT validation failed)\b/i,
  /\b(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ERR_[A-Z_]+)\b/i,
  /\b(?:HTTP|status|status code)\s*[:=]?\s*[45]\d\d\b/i,
  /\b[45]\d\d\b/i,
  /\b(?:error|code)\s*[:#]?\s*\d{4,6}\b/i,
  /\b(?:flutterwave|openrouter|zernio|supabase|postgres(?:ql)?|postgrest|nitro|tanstack)\b/i,
  /\b(?:api key|access token|client secret|bearer token|oauth|upstream|webhook signature|authorization header)\b/i,
  /\bmissing server environment variable|process\.env|(?:_API_KEY|_CLIENT_SECRET|_WEBHOOK_SECRET|SUPABASE_SERVICE_ROLE_KEY)\b/i,
  /\b(?:APIError|AxiosError|PostgrestError|FunctionsFetchError|FetchError|HTTPError)\b/i,
  /\b(?:permission denied for (?:table|relation|schema)|duplicate key value|violates .*constraint|relation .* does not exist)\b/i,
  /\b(?:TypeError|ReferenceError|SyntaxError|RangeError):/i,
  /^\s*at\s+.+\(.+\)$/m,
  /\b(?:stack trace|internal server error|unhandled exception)\b/i,
  /\b(?:fetch failed|failed to fetch|networkerror|provider request failed)\b/i,
];

export function isInternalErrorMessage(message: string): boolean {
  return INTERNAL_ERROR_PATTERNS.some((pattern) => pattern.test(message));
}

/** Return a useful product message without ever echoing provider/database diagnostics. */
export function userFacingErrorMessage(error: unknown, fallback: string): string {
  let message: string | null = null;
  if (error instanceof Error) message = error.message;
  else if (typeof error === "string") message = error;
  else if (error && typeof error === "object" && "message" in error) {
    const candidate = (error as { message?: unknown }).message;
    if (typeof candidate === "string") message = candidate;
  }
  if (!message?.trim() || isInternalErrorMessage(message)) return fallback;
  return message.trim().slice(0, 240);
}
