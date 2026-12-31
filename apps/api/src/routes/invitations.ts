import { Body, Controller, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { acceptInvitation } from '@lumora/db';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ApiError } from '../errors.ts';
import { SchemaPipe } from '../http.ts';
import { hashInvitationToken } from '../invitations.ts';
import { Tenancy } from '../tenancy.ts';

const acceptSchema = z.strictObject({ token: z.string().min(1).max(200) });

@Controller('invitations')
export class InvitationsController {
  readonly #tenancy: Tenancy;

  constructor(@Inject(Tenancy) tenancy: Tenancy) {
    this.#tenancy = tenancy;
  }

  @Post('accept')
  @HttpCode(200)
  accept(
    @Req() request: FastifyRequest,
    @Body(new SchemaPipe(acceptSchema)) input: z.infer<typeof acceptSchema>,
  ) {
    return this.#tenancy.identity(request, async (scope) => {
      const user = await scope.user();
      const result = await acceptInvitation(
        scope.transaction,
        hashInvitationToken(input.token),
      );
      // Unknown, used and expired tokens look the same.
      if (result.outcome !== 'accepted') {
        throw new ApiError(
          result.outcome === 'invalid' ? 'not_found' : 'already_member',
        );
      }
      const { organizationId, membershipId } = result;
      scope.logRecorded({
        organizationId,
        actorUserId: user.id,
        action: 'invitation.accepted',
        targetType: 'membership',
        targetId: membershipId,
      });
      const membership = await scope.transaction.membership.findFirstOrThrow({
        where: { organizationId, id: membershipId },
        include: { venues: { select: { venueId: true } } },
      });
      return {
        id: membership.id,
        organizationId,
        role: membership.role,
        venueIds: membership.venues.map(({ venueId }) => venueId),
      };
    });
  }
}
