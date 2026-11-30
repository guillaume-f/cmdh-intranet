import {
  ArgumentMetadata,
  BadRequestException,
  ValidationPipe,
} from '@nestjs/common';
import { ActivitiesController } from '../activities.controller';
import { ActivityStatus } from '../enums/activity-status.enum';
import { UpdateActivityRequest } from './update-activity.request';

// US-004 · review 🔴/🟡 + D24 = A — `status` is removed from
// UpdateActivityRequest. With the global ValidationPipe of `main.ts`
// (whitelist + forbidNonWhitelisted + transform), a PATCH /activities/:id body
// carrying `status` is refused with 400 before reaching the service, so the
// update route can neither unpublish (R10 bypass) nor publish (activity:publish
// bypass).
describe('UpdateActivityRequest under the app ValidationPipe (US-004 D24)', () => {
  // Same options as backend/src/main.ts.
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const metadata: ArgumentMetadata = {
    type: 'body',
    metatype: UpdateActivityRequest,
    data: '',
  };

  const validBody = (): Record<string, unknown> => ({
    id: 'activity-1',
    title: 'Nouveau titre',
    description: 'Nouvelle description',
    datetime: '2026-12-15T18:00:00.000Z',
    points: 20,
    location: 'Charleroi',
    requiresRegistration: true,
    requiresAttendanceValidation: false,
  });

  /** Resolves to the rejection reason; fails the test if `promise` resolves. */
  const rejectionOf = async (promise: Promise<unknown>): Promise<unknown> => {
    try {
      await promise;
    } catch (error) {
      return error;
    }
    throw new Error('Expected the body to be rejected, but it was accepted.');
  };

  const messagesOf = (error: unknown): string[] => {
    expect(error).toBeInstanceOf(BadRequestException);
    const response = (error as BadRequestException).getResponse() as {
      message: string[];
    };
    return response.message;
  };

  it('the PATCH /activities/:id body is typed UpdateActivityRequest (so the pipe applies these rules)', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      ActivitiesController.prototype,
      'updateActivity',
    ) as unknown[];

    expect(paramTypes).toContain(UpdateActivityRequest);
  });

  it('control: a valid body without status is accepted and carries no status', async () => {
    const result: unknown = await pipe.transform(validBody(), metadata);

    expect(result).toBeInstanceOf(UpdateActivityRequest);
    expect(result).not.toHaveProperty('status');
    expect(result).toMatchObject({ title: 'Nouveau titre', points: 20 });
  });

  it.each([ActivityStatus.DRAFT, ActivityStatus.PUBLISHED])(
    'a body carrying status "%s" is refused with 400 "property status should not exist"',
    async (status) => {
      const error = await rejectionOf(
        pipe.transform({ ...validBody(), status }, metadata),
      );

      expect(messagesOf(error)).toEqual(['property status should not exist']);
    },
  );

  it('status is no longer a declared field of the DTO (an invalid value is refused as unknown, not as a bad enum)', async () => {
    const error = await rejectionOf(
      pipe.transform({ ...validBody(), status: 'archived' }, metadata),
    );

    expect(messagesOf(error)).toEqual(['property status should not exist']);
  });
});
