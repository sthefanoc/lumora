import {
  CONTROL_CHARACTER_NOT_ALLOWED,
  MARKUP_NOT_ALLOWED,
  noticeDraftTextSchema,
} from '@lumora/contracts';
import { isPublishable, type Prisma } from '@lumora/db';
import { noticeOverflows } from '@lumora/display/text';
import { z } from 'zod';
import { invalidField, issue, type FieldErrorCode } from '../errors.ts';
import type { TenantScope } from '../tenancy.ts';

// Rules that several routes of this directory share.

/** Applies the draft rules of the contract and reports them as field codes. */
const draftText = (field: 'title' | 'body') =>
  z
    .string()
    .transform((value) => value.normalize('NFC').trim())
    .superRefine((value, context) => {
      const report = (code: FieldErrorCode) => {
        context.addIssue({ code: 'custom', ...issue(code) });
      };
      // Lone surrogates have no UTF-8 form.
      if (/\p{Cs}/u.test(value)) report('invalid_value');
      const result = noticeDraftTextSchema.shape[field].safeParse(value);
      for (const { message } of result.error?.issues ?? []) {
        if (
          message === MARKUP_NOT_ALLOWED ||
          message === CONTROL_CHARACTER_NOT_ALLOWED
        ) {
          report(message);
        } else {
          report(value === '' ? 'too_short' : 'too_long');
        }
      }
    });

export const noticeTitle = draftText('title');
export const noticeBody = draftText('body');

/** Measures with the same code as the player (decision 0012). */
export function requireFittingText(notice: {
  title: string;
  body: string;
}): void {
  if (noticeOverflows(notice)) throw invalidField('body', 'text_overflow');
}

export function requireInterval({
  startsAt,
  endsAt,
}: {
  startsAt: Date;
  endsAt: Date;
}): void {
  if (endsAt <= startsAt) throw invalidField('endsAt', 'end_not_after_start');
}

type AssetFilter = { id: string } | { digest: string };

/** An asset that may be used now, or null. */
export async function findUsableAsset(
  { transaction, organizationId }: TenantScope,
  where: AssetFilter,
): Promise<Prisma.AssetGetPayload<object> | null> {
  const assets = await transaction.asset.findMany({
    where: { organizationId, ...where },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  // Two assets can have the same file but other rights. The longest win.
  const now = new Date();
  const [best] = assets
    .filter((asset) => isPublishable(asset, now))
    .sort((a, b) => endOfRights(b) - endOfRights(a));
  return best ?? null;
}

/** Like `findUsableAsset`. The field names the asset in the request. */
export async function requireAsset(
  scope: TenantScope,
  where: AssetFilter,
  field: string,
): Promise<Prisma.AssetGetPayload<object>> {
  const asset = await findUsableAsset(scope, where);
  if (asset) return asset;
  const { transaction, organizationId } = scope;
  const count = await transaction.asset.count({
    where: { organizationId, ...where },
  });
  throw invalidField(
    field,
    count > 0 ? 'asset_not_publishable' : 'reference_not_found',
  );
}

const endOfRights = ({ rightsExpireAt }: { rightsExpireAt: Date | null }) =>
  rightsExpireAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
