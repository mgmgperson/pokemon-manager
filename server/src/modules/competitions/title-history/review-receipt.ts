import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import { TitleHistoryError } from './title-history.validation';

const secret = randomBytes(32);
const claimed = new Set<string>();
const signature = (domain: string, payload: unknown, nonce: string): string =>
  createHmac('sha256', secret)
    .update(JSON.stringify([domain, payload, nonce]))
    .digest('hex');

export function issueReviewReceipt(
  domain: 'reigns' | 'tour',
  payload: unknown,
): { nonce: string; token: string } {
  const nonce = randomUUID();
  return { nonce, token: signature(domain, payload, nonce) };
}

export async function useReviewReceipt<T>(
  domain: 'reigns' | 'tour',
  payload: unknown,
  receipt: { nonce: string; token: string },
  apply: () => Promise<T>,
): Promise<T> {
  if (
    !/^[a-f0-9]{64}$/.test(receipt.token) ||
    !timingSafeEqual(
      Buffer.from(receipt.token, 'hex'),
      Buffer.from(signature(domain, payload, receipt.nonce), 'hex'),
    )
  ) {
    throw new TitleHistoryError(
      409,
      'Draft changed after review or server restarted. Review again.',
    );
  }
  if (claimed.has(receipt.token))
    throw new TitleHistoryError(409, 'This review was already applied or is applying.');
  claimed.add(receipt.token);
  try {
    return await apply();
  } catch (error) {
    claimed.delete(receipt.token);
    throw error;
  }
}
