import axios from 'axios';
import { API_BASE_URL } from '../config';

// Centralized tRPC client. Verified format:
// GET /api/trpc/<procedure>?input={"json":<input|null>}
// -> {"result":{"data":{"json":<payload>}}}
const http = axios.create({ baseURL: API_BASE_URL, timeout: 15000 });

export async function trpc<T>(procedure: string, input: unknown = null): Promise<T> {
  const inputParam = encodeURIComponent(JSON.stringify({ json: input }));
  let lastError: unknown;
  // No silent retries: errors surface fast.
  for (let attempt = 0; attempt < 1; attempt++) {
    try {
      const res = await http.get(`/api/trpc/${procedure}?input=${inputParam}`);
      const payload = res.data?.result?.data?.json;
      if (payload === undefined) throw new Error(`Unexpected response from ${procedure}`);
      return payload as T;
    } catch (e) {
      lastError = e;
      const status = (e as any)?.response?.status;
      if (status && status < 500) break; // don't retry client errors
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`Request failed: ${procedure}`);
}

export const asArray = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
