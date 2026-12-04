'use strict';

// An error for a failed HTTP answer that keeps the status and the Retry-After
// the server asked for, so a caller can wait out a 429 instead of giving up.
function httpError(response, message) {
  const error = new Error(message);
  error.status = response.status;
  const seconds = Number(response.headers?.get?.('retry-after'));
  if (seconds > 0) error.retryAfterMs = seconds * 1000;
  return error;
}

module.exports = { httpError };
