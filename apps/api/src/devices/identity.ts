import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Injectable,
  Post,
  Req,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import {
  claimDevice,
  createChallenge,
  issueDeviceToken,
  redeemChallenge,
  type PrismaClient,
} from '@lumora/db';
import { isDevicePublicKey, verifyDeviceSignature } from '@lumora/signing';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Public } from '../authentication.ts';
import type { Config } from '../config.ts';
import { ApiError, rateLimited } from '../errors.ts';
import { SchemaPipe, uuid } from '../http.ts';
import { RateLimits } from '../rate-limits.ts';
import { DATABASE } from '../tenancy.ts';
import { CONFIG } from '../tokens.ts';
import { createSecret, hashSecret, normalizePairingCode } from './secrets.ts';

/** Unpadded base64url of a fixed number of bytes, in its only valid form. */
const bytes = (length: number) =>
  z
    .string()
    .max(200)
    .refine((value) => {
      const decoded = Buffer.from(value, 'base64url');
      return (
        decoded.length === length && decoded.toString('base64url') === value
      );
    });

const claimSchema = z.strictObject({
  code: z.string().min(1).max(40),
  publicKey: bytes(32).refine((value) =>
    isDevicePublicKey(Buffer.from(value, 'base64url')),
  ),
});
const challengeSchema = z.strictObject({ bindingId: uuid });
const tokenSchema = z.strictObject({
  bindingId: uuid,
  nonce: bytes(32),
  signature: bytes(64),
});

/** Guards run before validation, so malformed requests count as well. */
@Injectable()
class SourceLimitGuard implements CanActivate {
  readonly #limits: RateLimits;

  constructor(@Inject(RateLimits) limits: RateLimits) {
    this.#limits = limits;
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const isClaim = request.routeOptions.url?.endsWith('/claim');
    this.#limits.consume(isClaim ? 'claims' : 'deviceAuthentication', request);
    return true;
  }
}

/** For devices without an access token (decision 0008). */
@Public()
@UseGuards(SourceLimitGuard)
@Controller('devices')
export class DevicesController {
  readonly #database: PrismaClient;
  readonly #config: Config;

  constructor(
    @Inject(DATABASE) database: PrismaClient,
    @Inject(CONFIG) config: Config,
  ) {
    this.#database = database;
    this.#config = config;
  }

  @Post('claim')
  async claim(
    @Req() request: FastifyRequest,
    @Body(new SchemaPipe(claimSchema)) input: z.infer<typeof claimSchema>,
  ) {
    const result = await claimDevice(this.#database, {
      codeHash: hashSecret(normalizePairingCode(input.code)),
      publicKey: Buffer.from(input.publicKey, 'base64url'),
    });
    // Unknown, used and expired codes look the same.
    if (result.outcome !== 'claimed') {
      throw new ApiError(
        result.outcome === 'invalid' ? 'not_found' : 'public_key_in_use',
      );
    }
    const { bindingId, expiresAt } = result;
    request.log.info({ bindingId }, 'device claimed');
    // The device shows the fingerprint of its own key, not one from here.
    return { bindingId, expiresAt };
  }

  @Post('challenges')
  @HttpCode(200)
  async challenge(
    @Body(new SchemaPipe(challengeSchema))
    { bindingId }: z.infer<typeof challengeSchema>,
  ) {
    const { secret, hash } = createSecret();
    const expiresAt = await createChallenge(this.#database, {
      bindingId,
      nonceHash: hash,
    });
    return { nonce: secret, expiresAt };
  }

  @Post('tokens')
  @HttpCode(200)
  async token(
    @Body(new SchemaPipe(tokenSchema)) input: z.infer<typeof tokenSchema>,
  ) {
    const { bindingId, nonce } = input;
    // Committed before the check, so a wrong signature uses the nonce up.
    const challenge = await redeemChallenge(this.#database, {
      bindingId,
      nonceHash: hashSecret(nonce),
    });
    if (
      !challenge ||
      !verifyDeviceSignature(
        challenge.publicKey,
        {
          audience: this.#config.oidc.audience,
          bindingId,
          nonce,
          expiresAt: challenge.expiresAt.toISOString(),
        },
        Buffer.from(input.signature, 'base64url'),
      )
    ) {
      throw new ApiError('invalid_token');
    }
    switch (challenge.status) {
      case 'pending':
        throw new ApiError('binding_pending');
      case 'expired':
        throw new ApiError('invalid_token');
      case 'revoked':
        throw new ApiError('binding_revoked');
    }

    const { secret, hash } = createSecret();
    const result = await issueDeviceToken(this.#database, {
      bindingId,
      tokenHash: hash,
      limitPerMinute: this.#config.rateLimits.deviceTokens,
    });
    // Revoked since the nonce was redeemed.
    if (result.outcome === 'not_current') {
      throw new ApiError('binding_revoked');
    }
    if (result.outcome === 'limited') {
      throw rateLimited(result.retryAfterSeconds);
    }
    return {
      accessToken: secret,
      tokenType: 'Bearer',
      expiresAt: result.expiresAt,
    };
  }
}
