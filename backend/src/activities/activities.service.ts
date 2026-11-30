import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { activityDateValidator } from 'src/validators/business-rules/activity-date';
import { Repository } from 'typeorm';
import { isUniqueViolation } from '../database/unique-violation.util';
import { ACTIVITY_ERROR_CODES, activityBadRequest } from './activity-errors';
import { Activity } from './entities/activity.entity';
import { AttendanceValidation } from './entities/attendance-validation.entity';
import { Registration } from './entities/registration.entity';
import { ActivityStatus } from './enums/activity-status.enum';
import { ActivityDto } from './models/activity.dto';
import { AttendanceValidationDto } from './models/attendance-validation.dto';
import { CreateActivityRequest } from './models/create-activity.request';
import { UpdateActivityRequest } from './models/update-activity.request';

@Injectable()
export class ActivitiesService {
  constructor(
    @InjectRepository(Activity)
    private readonly activitiesRepository: Repository<Activity>,
    @InjectRepository(Registration)
    private readonly registrationsRepository: Repository<Registration>,
    @InjectRepository(AttendanceValidation)
    private readonly attendanceRepository: Repository<AttendanceValidation>,
  ) {}

  async findAll(
    userId: string,
    includeDrafts: boolean,
  ): Promise<Array<ActivityDto>> {
    const activities = await this.activitiesRepository.find(
      includeDrafts ? {} : { where: { status: ActivityStatus.PUBLISHED } },
    );

    const registrationActivityIds = activities
      .filter((activity) => activity.requiresRegistration)
      .map((activity) => activity.id);

    if (registrationActivityIds.length === 0) {
      return activities.map(
        (activity) =>
          ({
            ...activity,
            isRegistered: false,
            registeredAt: null,
          }) as ActivityDto,
      );
    }

    const registrations = await this.registrationsRepository
      .createQueryBuilder('registration')
      .select('registration.activityId', 'activityId')
      .addSelect('registration.registeredAt', 'registeredAt')
      .where('registration.activityId IN (:...activityIds)', {
        activityIds: registrationActivityIds,
      })
      .andWhere('registration.userId = :userId', { userId })
      .getRawMany<{ activityId: string; registeredAt: Date }>();

    const registrationsByActivityId = new Map(
      registrations.map((registration) => [
        registration.activityId,
        registration,
      ]),
    );

    return activities.map((activity) => {
      const registration = registrationsByActivityId.get(activity.id);

      return {
        ...activity,
        isRegistered: Boolean(registration),
        registeredAt: registration ? new Date(registration.registeredAt) : null,
      } as ActivityDto;
    });
  }

  async findById(id: string): Promise<ActivityDto> {
    const activity = await this.activitiesRepository.findOne({ where: { id } });
    if (!activity) throw new NotFoundException(`Activity ${id} not found`);
    return activity as ActivityDto;
  }

  async findByIdWithRegistration(
    id: string,
    userId: string,
    includeDrafts: boolean,
  ): Promise<ActivityDto> {
    const activity = (await this.findVisibleById(
      id,
      includeDrafts,
    )) as ActivityDto;

    if (!activity.requiresRegistration) {
      return {
        ...activity,
        isRegistered: false,
        registeredAt: null,
      };
    }

    const registration = await this.registrationsRepository
      .createQueryBuilder('registration')
      .select('registration.id', 'id')
      .addSelect('registration.registeredAt', 'registeredAt')
      .where('registration.activityId = :activityId', { activityId: id })
      .andWhere('registration.userId = :userId', { userId })
      .getRawOne<{ id: string; registeredAt: Date }>();

    return {
      ...activity,
      isRegistered: Boolean(registration),
      registeredAt: registration?.registeredAt ?? null,
    };
  }

  async deleteActivity(id: string): Promise<void> {
    const activity = await this.findById(id);
    this.assertNotPast(activity, 'A past activity cannot be deleted.');
    await this.activitiesRepository.delete(id);
  }

  private isPast(activity: Pick<Activity, 'datetime'>): boolean {
    return new Date(activity.datetime).getTime() <= Date.now();
  }

  private assertNotPast(
    activity: Pick<Activity, 'datetime'>,
    message: string,
  ): void {
    if (this.isPast(activity)) {
      throw new BadRequestException(message);
    }
  }

  /**
   * R2: a draft hidden from the caller answers exactly like a missing
   * activity (same exception, same message).
   */
  private async findVisibleById(
    id: string,
    includeDrafts: boolean,
  ): Promise<Activity> {
    const activity = await this.activitiesRepository.findOne({ where: { id } });
    if (
      !activity ||
      (!includeDrafts && activity.status === ActivityStatus.DRAFT)
    ) {
      throw new NotFoundException(`Activity ${id} not found`);
    }
    return activity;
  }

  private assertPublished(activity: Pick<Activity, 'status'>): void {
    if (activity.status !== ActivityStatus.PUBLISHED) {
      throw activityBadRequest(ACTIVITY_ERROR_CODES.NOT_PUBLISHED);
    }
  }

  /** R8 / D9: 404, then "not published", then "no validation required". */
  private async assertAttendanceValidationAllowed(
    activityId: string,
  ): Promise<void> {
    // includeDrafts = true: drafts must reach assertPublished (400, not 404).
    const activity = await this.findVisibleById(activityId, true);
    this.assertPublished(activity);
    if (!activity.requiresAttendanceValidation) {
      throw new BadRequestException(
        `Activity ${activityId} does not require attendance validation`,
      );
    }
  }

  async create(
    activityData: CreateActivityRequest,
    userId: string,
  ): Promise<ActivityDto> {
    const activityDate = new Date(activityData.datetime);
    if (!activityDateValidator(activityDate)) {
      throw new BadRequestException(
        'The activity datetime must be a valid date and in the future.',
      );
    }

    const activity = this.activitiesRepository.create(activityData);
    activity.createdById = userId;
    const savedActivity = await this.activitiesRepository.save(activity);
    return this.findById(savedActivity.id);
  }

  async updateActivity(
    activityId: string,
    activityData: UpdateActivityRequest,
  ): Promise<ActivityDto> {
    let activity = await this.activitiesRepository.findOne({
      where: { id: activityId },
    });

    if (!activity) {
      throw new NotFoundException(`Activity ${activityId} not found`);
    }

    this.assertNotPast(activity, 'A past activity cannot be modified.');

    if (
      activityData.datetime !== undefined &&
      !activityDateValidator(new Date(activityData.datetime))
    ) {
      throw new BadRequestException(
        'The activity datetime must be a valid date and in the future.',
      );
    }

    // The URL selects the activity, regardless of the body id.
    activity = {
      ...activity,
      ...activityData,
      id: activity.id,
      status: activity.status,
    };

    // Never write the snapshot's status: it may have changed concurrently.
    await this.activitiesRepository.update(activity.id, {
      title: activity.title,
      description: activity.description,
      datetime: activity.datetime,
      points: activity.points,
      location: activity.location,
      requiresRegistration: activity.requiresRegistration,
      requiresAttendanceValidation: activity.requiresAttendanceValidation,
    });
    return this.findById(activity.id);
  }

  async getParticipants(
    activityId: string,
    includeDrafts: boolean,
  ): Promise<AttendanceValidationDto[]> {
    await this.findVisibleById(activityId, includeDrafts);

    const validations = await this.attendanceRepository
      .createQueryBuilder('attendance')
      .leftJoinAndSelect('attendance.user', 'user')
      .where('attendance.activityId = :activityId', { activityId })
      .getMany();

    return validations.map((validation) => ({
      userId: validation.user.id,
      firstName: validation.user.firstName,
      lastName: validation.user.lastName,
      isPresent: validation.isPresent,
      presenceValidatedAt: validation.validatedAt,
    }));
  }

  async deleteParticipant(activityId: string, userId: string): Promise<void> {
    await this.registrationsRepository
      .createQueryBuilder()
      .delete()
      .from(Registration)
      .where('activityId = :activityId', { activityId })
      .andWhere('userId = :userId', { userId })
      .execute();
    await this.attendanceRepository
      .createQueryBuilder()
      .delete()
      .from(AttendanceValidation)
      .where('activityId = :activityId', { activityId })
      .andWhere('userId = :userId', { userId })
      .execute();
  }

  async validatePresence(
    activityId: string,
    userId: string,
    isPresent: boolean,
  ): Promise<void> {
    await this.assertAttendanceValidationAllowed(activityId);

    const existing = await this.findAttendance(activityId, userId);
    if (existing) {
      existing.isPresent = isPresent;
      await this.attendanceRepository.save(existing);
      return;
    }

    try {
      await this.attendanceRepository.save(
        this.attendanceRepository.create({
          activity: { id: activityId } as Activity,
          user: { id: userId },
          isPresent,
        }),
      );
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Lost a concurrent insert race: apply our value to the winning row.
      await this.attendanceRepository
        .createQueryBuilder()
        .update(AttendanceValidation)
        .set({ isPresent })
        .where('activityId = :activityId', { activityId })
        .andWhere('userId = :userId', { userId })
        .execute();
    }
  }

  async bulkAddParticipants(
    activityId: string,
    userIds: string[],
  ): Promise<void> {
    await this.assertAttendanceValidationAllowed(activityId);

    for (const userId of new Set(userIds)) {
      if (await this.findAttendance(activityId, userId)) continue;

      try {
        await this.attendanceRepository.save(
          this.attendanceRepository.create({
            activity: { id: activityId } as Activity,
            user: { id: userId },
            isPresent: true,
          }),
        );
      } catch (error) {
        // Lost a concurrent insert race: the winning row is left untouched.
        if (!isUniqueViolation(error)) throw error;
      }
    }
  }

  async register(
    activityId: string,
    userId: string,
    includeDrafts: boolean,
  ): Promise<Registration> {
    const activity = await this.findVisibleById(activityId, includeDrafts);
    this.assertPublished(activity);

    if (!activity.requiresRegistration) {
      throw new BadRequestException(
        `Activity ${activityId} does not require registration`,
      );
    }

    this.assertNotPast(activity, 'The registration deadline has passed.');

    const existing = await this.findRegistration(activityId, userId);
    if (existing) {
      return existing;
    }

    try {
      return await this.registrationsRepository.save(
        this.registrationsRepository.create({
          activity: { id: activityId } as Activity,
          user: { id: userId },
        }),
      );
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Lost a concurrent insert race: return the winning registration.
      const winner = await this.findRegistration(activityId, userId);
      if (!winner) throw error;
      return winner;
    }
  }

  private findRegistration(
    activityId: string,
    userId: string,
  ): Promise<Registration | null> {
    return this.registrationsRepository
      .createQueryBuilder('registration')
      .where('registration.activityId = :activityId', { activityId })
      .andWhere('registration.userId = :userId', { userId })
      .getOne();
  }

  private findAttendance(
    activityId: string,
    userId: string,
  ): Promise<AttendanceValidation | null> {
    return this.attendanceRepository
      .createQueryBuilder('attendance')
      .where('attendance.activityId = :activityId', { activityId })
      .andWhere('attendance.userId = :userId', { userId })
      .getOne();
  }

  async unregister(
    activityId: string,
    userId: string,
    includeDrafts: boolean,
  ): Promise<void> {
    const activity = await this.findVisibleById(activityId, includeDrafts);
    this.assertNotPast(activity, 'The unregistration deadline has passed.');
    await this.deleteParticipant(activityId, userId);
  }

  async updateStatus(
    activityId: string,
    status: ActivityStatus,
  ): Promise<ActivityDto> {
    const activity = await this.activitiesRepository.findOne({
      where: { id: activityId },
    });

    if (!Object.values(ActivityStatus).includes(status)) {
      throw new BadRequestException(
        `Invalid activity status: ${status}. Allowed values: ${Object.values(ActivityStatus).join(', ')}`,
      );
    }

    if (!activity) {
      throw new NotFoundException(`Activity ${activityId} not found`);
    }

    this.assertNotPast(activity, 'A past activity cannot be modified.');

    // R10 / D21: check-then-write without lock (race accepted as debt).
    if (
      status === ActivityStatus.DRAFT &&
      activity.status === ActivityStatus.PUBLISHED &&
      (await this.hasParticipations(activityId))
    ) {
      throw activityBadRequest(ACTIVITY_ERROR_CODES.HAS_PARTICIPATIONS);
    }

    activity.status = status;
    const updatedActivity = await this.activitiesRepository.save(activity);

    return {
      ...updatedActivity,
      isRegistered: false,
      registeredAt: null,
    } as ActivityDto;
  }

  /** R10: at least one registration or attendance record (present or absent). */
  private async hasParticipations(activityId: string): Promise<boolean> {
    const registrations = await this.registrationsRepository
      .createQueryBuilder('registration')
      .where('registration.activityId = :activityId', { activityId })
      .getCount();
    if (registrations > 0) return true;

    const attendances = await this.attendanceRepository
      .createQueryBuilder('attendance')
      .where('attendance.activityId = :activityId', { activityId })
      .getCount();
    return attendances > 0;
  }
}
