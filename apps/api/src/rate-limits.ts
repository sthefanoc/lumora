import { isIPv6 } from 'node:net';
import { Inject, Injectable } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { Config } from './config.ts';
import { rateLimited } from './errors.ts';
import { CONFIG } from './tokens.ts';

const WINDOW_MS = 60_000;

/**
 * Allows `limit` requests in any 60 seconds for each key. It counts in the
 * memory of one process. Refused requests do not count, so a client that
 * keeps trying still gets its share.
 */
export class RateLimiter {
  readonly #limit: number;
  readonly #maxKeys: number;
  readonly #now: () => number;
  /** Times of accepted requests. The least recently used key comes first. */
  readonly #requests = new Map<string, number[]>();

  constructor(
    limit: number,
    { maxKeys = 50_000, now = () => performance.now() } = {},
  ) {
    this.#limit = limit;
    this.#maxKeys = maxKeys;
    this.#now = now;
  }

  /** Returns 0, or the seconds to wait. */
  consume(key: string): number {
    const now = this.#now();
    const times = (this.#requests.get(key) ?? []).filter(
      (time) => time > now - WINDOW_MS,
    );
    this.#requests.delete(key);
    this.#requests.set(key, times);
    this.#evict(now);
    const [oldest] = times;
    if (oldest !== undefined && times.length >= this.#limit) {
      return Math.ceil((oldest + WINDOW_MS - now) / 1000);
    }
    times.push(now);
    return 0;
  }

  /** Drops idle keys, and the oldest ones when there are too many. */
  #evict(now: number): void {
    for (const [key, times] of this.#requests) {
      const last = times.at(-1);
      const idle = last !== undefined && last <= now - WINDOW_MS;
      if (!idle && this.#requests.size <= this.#maxKeys) return;
      this.#requests.delete(key);
    }
  }
}

/**
 * One network can use a whole /64 of IPv6 addresses, so they count together.
 */
export function addressKey(address: string): string {
  const [plain = ''] = address.split('%');
  const [, mapped] = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(plain) ?? [];
  if (mapped !== undefined) return mapped;
  if (!isIPv6(plain)) return plain;
  // The URL parser writes every address in one form, without dotted parts.
  const { hostname } = new URL(`http://[${plain}]`);
  const [head = '', tail] = hostname.slice(1, -1).split('::');
  const groups = head === '' ? [] : head.split(':');
  if (tail !== undefined) {
    const last = tail === '' ? [] : tail.split(':');
    while (groups.length + last.length < 8) groups.push('0');
    groups.push(...last);
  }
  return `${groups.slice(0, 4).join(':')}::/64`;
}

type AddressLimit = 'claims' | 'deviceAuthentication' | 'failedSignIns';
type BindingLimit = 'eventBatches' | 'heartbeats';

/** Limits in this process. The database counts the tokens of a binding. */
@Injectable()
export class RateLimits {
  readonly #limiters: Record<AddressLimit | BindingLimit, RateLimiter>;

  constructor(@Inject(CONFIG) { rateLimits }: Config) {
    this.#limiters = {
      claims: new RateLimiter(rateLimits.claims),
      deviceAuthentication: new RateLimiter(rateLimits.deviceAuthentication),
      eventBatches: new RateLimiter(rateLimits.eventBatches),
      failedSignIns: new RateLimiter(rateLimits.failedSignIns),
      heartbeats: new RateLimiter(rateLimits.heartbeats),
    };
  }

  /** Throws `rate_limited` when the address has used up its limit. */
  consume(name: AddressLimit, request: FastifyRequest): void {
    this.#consume(name, addressKey(request.ip));
  }

  /** Throws `rate_limited` when the device has used up its limit. */
  consumeForBinding(name: BindingLimit, bindingId: string): void {
    this.#consume(name, bindingId);
  }

  #consume(name: AddressLimit | BindingLimit, key: string): void {
    const seconds = this.#limiters[name].consume(key);
    if (seconds > 0) throw rateLimited(seconds);
  }
}
