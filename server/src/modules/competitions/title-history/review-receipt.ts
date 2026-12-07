import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import { z } from 'zod';
import { TitleHistoryError } from './title-history.validation';

// Receipts bind a review to the exact draft it approved. They expire on restart.
const secret = randomBytes(32);
const claimed = new Set<string>();
const HEX_TOKEN = /^[a-f0-9]{64}$/;
type ReviewDomain = 'reigns' | 'tour';

const signature = (domain: ReviewDomain, payload: unknown, nonce: string): string =>
  createHmac('sha256', secret)
    .update(JSON.stringify([domain, payload, nonce]))
    .digest('hex');

/** Fields every apply request carries alongside its reviewed draft. */
export const appliedReviewFields = {
  draft: z.unknown(),
  nonce: z.uuid(),
  token: z.string().regex(HEX_TOKEN),
  confirm: z.literal(true),
};

export function issueReviewReceipt(
  domain: ReviewDomain,
  payload: unknown,
): { nonce: string; token: string } {
  const nonce = randomUUID();
  return { nonce, token: signature(domain, payload, nonce) };
}

/** Runs apply once per receipt, and only for the payload that was reviewed. */
export async function useReviewReceipt<T>(
  domain: ReviewDomain,
  payload: unknown,
  receipt: { nonce: string; token: string },
  apply: () => Promise<T>,
): Promise<T> {
  const expected = Buffer.from(signature(domain, payload, receipt.nonce), 'hex');
  if (
    !HEX_TOKEN.test(receipt.token) ||
    !timingSafeEqual(Buffer.from(receipt.token, 'hex'), expected)
  ) {
    throw new TitleHistoryError(
      409,
      'Draft changed after review or server restarted. Review again.',
    );
  }
  if (claimed.has(receipt.token)) {
    throw new TitleHistoryError(409, 'This review was already applied or is applying.');
  }
  claimed.add(receipt.token);
  try {
    return await apply();
  } catch (error) {
    claimed.delete(receipt.token);
    throw error;
  }
}
