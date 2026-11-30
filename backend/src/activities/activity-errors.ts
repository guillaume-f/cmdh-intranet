import { BadRequestException } from '@nestjs/common';

/** Business refusal codes the front can recognise (ADR-0002). */
export const ACTIVITY_ERROR_CODES = {
  NOT_PUBLISHED: 'ACTIVITY_NOT_PUBLISHED',
  HAS_PARTICIPATIONS: 'ACTIVITY_HAS_PARTICIPATIONS',
} as const;

export type ActivityErrorCode =
  (typeof ACTIVITY_ERROR_CODES)[keyof typeof ACTIVITY_ERROR_CODES];

export const ACTIVITY_ERROR_MESSAGES: Record<ActivityErrorCode, string> = {
  ACTIVITY_NOT_PUBLISHED: 'The activity is not published.',
  ACTIVITY_HAS_PARTICIPATIONS:
    'An activity with registrations or attendance records cannot be set back to draft.',
};

export function activityBadRequest(
  code: ActivityErrorCode,
): BadRequestException {
  return new BadRequestException({
    statusCode: 400,
    error: 'Bad Request',
    message: ACTIVITY_ERROR_MESSAGES[code],
    code,
  });
}
