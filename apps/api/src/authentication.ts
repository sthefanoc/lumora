import {
  Inject,
  Injectable,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Identity } from '@lumora/db';
import type { FastifyRequest } from 'fastify';
import { createRemoteJWKSet, errors, jwtVerify, type JWTPayload } from 'jose';
import { z } from 'zod';
import type { Config } from './config.ts';
import { ApiError, describe } from './errors.ts';
import { RateLimits } from './rate-limits.ts';

/** A person with a verified access token. */
export interface Person extends Identity {
  /** The token proves multi-factor authentication. */
  mfa: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    person: Person | null;
  }
}

/** The signature uses a public key. Shared secrets are never accepted. */
const algorithms = ['RS256', 'PS256', 'ES256', 'EdDSA'];

const discoverySchema = z.object({
  issuer: z.string(),
  jwks_uri: z.url({ protocol: /^https?$/ }),
});

/** The provider could not be asked, so the token is neither valid nor invalid. */
class ProviderUnavailable extends Error {}

@Injectable()
export class TokenVerifier {
  readonly #oidc: Config['oidc'];
  #keys: Promise<ReturnType<typeof createRemoteJWKSet>> | undefined;

  constructor(oidc: Config['oidc']) {
    this.#oidc = oidc;
  }

  async verify(token: string): Promise<Person> {
    const keys = await this.#getKeys();
    const { payload } = await jwtVerify(
      token,
      async (header, input) => {
        try {
          return await keys(header, input);
        } catch (error) {
          if (
            error instanceof errors.JWKSNoMatchingKey ||
            error instanceof errors.JWKSMultipleMatchingKeys ||
            error instanceof errors.JOSENotSupported
          ) {
            throw error;
          }
          throw new ProviderUnavailable('Key set', { cause: error });
        }
      },
      {
        issuer: this.#oidc.issuer,
        audience: this.#oidc.audience,
        algorithms,
        requiredClaims: ['exp', 'iat', 'sub'],
        clockTolerance: 5,
      },
    );
    if (!isSubject(payload.sub)) {
      throw new errors.JWTClaimValidationFailed('Invalid subject', payload);
    }
    return {
      issuer: this.#oidc.issuer,
      subject: payload.sub,
      mfa: this.#provesMfa(payload),
    };
  }

  #provesMfa({ acr, amr }: JWTPayload): boolean {
    const { mfaAcrValues, mfaAmrValues } = this.#oidc;
    return (
      (typeof acr === 'string' && mfaAcrValues.includes(acr)) ||
      (Array.isArray(amr) &&
        amr.some((value) => mfaAmrValues.includes(value as string)))
    );
  }

  #getKeys() {
    this.#keys ??= this.#discover().catch((error: unknown) => {
      this.#keys = undefined;
      throw new ProviderUnavailable('Discovery', { cause: error });
    });
    return this.#keys;
  }

  async #discover() {
    const { issuer } = this.#oidc;
    const response = await fetch(
      `${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`,
      { redirect: 'error', signal: AbortSignal.timeout(5000) },
    );
    if (!response.ok) throw new Error(`Status ${response.status}`);
    const document = discoverySchema.parse(await response.json());
    if (document.issuer !== issuer) throw new Error('Different issuer');
    const keysUrl = new URL(document.jwks_uri);
    if (keysUrl.protocol !== new URL(issuer).protocol) {
      throw new Error('Key set without HTTPS');
    }
    return createRemoteJWKSet(keysUrl);
  }
}

/**
 * OpenID Connect allows 255 characters. The database cannot store NUL, and
 * would store different lone surrogates as the same text.
 */
const isSubject = (value: unknown): value is string =>
  typeof value === 'string' && /^[^\p{Cc}\p{Cs}]{1,255}$/u.test(value);

export function bearerToken(request: FastifyRequest): string | undefined {
  const { authorization = '' } = request.headers;
  return /^Bearer ([\w.~+/-]+=*)$/i.exec(authorization)?.[1];
}

const PUBLIC = 'lumora:public';

/** Opens a route to requests without a person's token. */
export const Public = () => SetMetadata(PUBLIC, true);

/** Applies to every route that is not explicitly public. */
@Injectable()
export class AuthenticationGuard implements CanActivate {
  readonly #verifier: TokenVerifier;
  readonly #reflector: Reflector;
  readonly #limits: RateLimits;

  constructor(
    @Inject(TokenVerifier) verifier: TokenVerifier,
    @Inject(Reflector) reflector: Reflector,
    @Inject(RateLimits) limits: RateLimits,
  ) {
    this.#limits = limits;
    this.#verifier = verifier;
    this.#reflector = reflector;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.#reflector.getAllAndOverride<boolean | undefined>(
      PUBLIC,
      [context.getHandler(), context.getClass()],
    );
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const token = bearerToken(request);
    if (token === undefined) throw this.#failure(request);
    try {
      request.person = await this.#verifier.verify(token);
    } catch (error) {
      if (error instanceof ProviderUnavailable) {
        request.log.error(
          { error: describe(error), cause: describe(error.cause) },
          'identity provider unavailable',
        );
        throw new ApiError('identity_provider_unavailable');
      }
      if (error instanceof errors.JOSEError) {
        request.log.info({ reason: error.code }, 'token rejected');
        throw this.#failure(request);
      }
      throw error;
    }
    return true;
  }

  /**
   * Counts a failed sign-in. Signed tokens cannot be guessed, so a valid one
   * still works from an address that others have used up.
   */
  #failure(request: FastifyRequest): ApiError {
    this.#limits.consume('failedSignIns', request);
    return new ApiError('invalid_token');
  }
}
