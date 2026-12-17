import axios from 'axios';

/** Where the backend runs; every request URL starts here. */
export const API_BASE = 'http://localhost:5050';

/** The server's `{ error }` message for a failed request, else the error's own message. */
export function apiErrorMessage(error: unknown, fallback = 'Unable to complete the request'): string {
  if (
    axios.isAxiosError<{ error?: unknown } | undefined>(error) &&
    typeof error.response?.data?.error === 'string'
  ) {
    return error.response.data.error;
  }
  return error instanceof Error ? error.message : fallback;
}
