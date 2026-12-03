// Only known runtime categories may reach logs. Error messages can contain credentials.
const ERROR_NAMES = new Set(['TypeError', 'RangeError', 'AbortError', 'TimeoutError', 'Error']);
const TRANSPORT_CODES = new Set([
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENETUNREACH',
  'EHOSTUNREACH', 'EPIPE', 'ERR_INVALID_CHAR', 'ERR_INVALID_URL', 'ERR_INVALID_ARG_TYPE',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET', 'UND_ERR_ABORTED', 'UND_ERR_INVALID_ARG',
  'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

export function getSafeModelErrorDetails(error: unknown): { errorType?: string; errorCode?: string } {
  if (!(error instanceof Error)) return {};
  const errorType = ERROR_NAMES.has(error.name) ? error.name : undefined;
  // Node fetch wraps transport failures in TypeError.cause.
  const candidates = [error.cause, error];
  for (const candidate of candidates) {
    if (candidate && typeof candidate === 'object' && 'code' in candidate
        && typeof candidate.code === 'string' && TRANSPORT_CODES.has(candidate.code)) {
      return { errorType, errorCode: candidate.code };
    }
  }
  return { errorType };
}
