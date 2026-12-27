# 0008 Device pairing, tokens and revocation

**Gaps.** The specification leaves open the code strength, attempt limits, signature format, confirmation step, effect of revocation on local content and fate of a revoked device's queued events.

**Pairing.**

- A pairing code is 10 random characters from the Crockford base32 alphabet, about 50 bits. Only its hash is stored. It lasts 10 minutes, and a new code cancels the earlier one.
- The device creates an Ed25519 key pair and sends the code with its public key. One atomic update consumes the code. Two simultaneous claims cannot both succeed.
- The binding stays pending for up to one hour. Device and console both show the first 16 bytes of the public key's SHA-256 digest, as eight groups of four hexadecimal characters. An administrator compares them and confirms.
- Confirming a replacement revokes the screen's previous binding in the same transaction.
- A binding that nobody confirms in time cannot authenticate or be confirmed. The device then receives `invalid_token`, because only a revocation may remove its content.
- The API refuses a public key of small order or in a non-canonical form. Anyone could sign with some of those keys.
- Keys are rotated by pairing again. Every pairing needs a new key, and the API refuses one that it has seen.

**Authentication.**

- A challenge returns a nonce of 32 random bytes and an expiry 60 seconds later. The device signs these UTF-8 lines with Ed25519. They are joined by a line feed, with no final line feed.

```text
lumora-device-auth-v1
<API audience>
<binding ID>
<nonce, base64url without padding>
<expiry, exactly as received>
```

- The API checks the stored values, then consumes the nonce atomically, also when the signature is invalid.
- A challenge request gives the same form of answer for unknown bindings. The token request returns 401 for an invalid identity, 403 with `binding_pending` before confirmation and 401 with `binding_revoked` after revocation. The last two need a valid signature.
- The access token is a random 32-byte opaque value, stored as a hash, valid for 15 minutes. Every device call checks the binding's current state.

**Rate limits.** Defaults are configurable. An exceeded limit returns 429 with `Retry-After`.

| Request | Limit |
| --- | --- |
| Pairing claims | 10 per minute per source address |
| Challenges and token requests | 600 per minute per source address |
| Tokens issued after a valid signature | 10 per minute per binding |
| Heartbeats | 10 per minute per binding |
| Uploads of up to 100 playback events | 120 per minute per binding |
| Failed human authentication | 30 per minute per source address |

A limit applies to any 60 seconds. Refused requests do not count. A failed sign-in above the limit gets 429 instead of 401, but a valid token always works. Signed tokens cannot be guessed, and people who share an address must not lock each other out.

No limit counts unauthenticated requests against a binding, and a new challenge does not cancel an earlier one. Knowing a binding ID is therefore not enough to block that device.

**Revocation.**

- Download URLs last at most five minutes. A URL issued just before revocation can work for that time. No new URL is issued afterwards.
- A connected player that receives `binding_revoked` removes its schedule, media and queued events, then shows the slate. Any other authentication failure keeps cached content, so a faulty restore cannot blank the fleet.
- A disconnected revoked player can show content until its lease ends, at most 96 hours.
- Events still queued on a revoked device are lost. Revoked bindings have no exception, because T04 requires every new request to fail. The API marks reporting for the screen incomplete from the last acknowledged event to the revocation. An event with an impossible time does not count as acknowledged here. Missing plays are not charged.
- For a planned replacement, the heartbeat reports the number of queued events. The console warns before confirmation when it is not zero or contact is stale.
