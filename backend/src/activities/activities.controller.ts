import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { PERMISSIONS } from '../auth/constants/permissions.constants';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { RolesService } from '../roles/roles.service';
import { User } from '../users/entities/user.entity';
import { ActivitiesService } from './activities.service';
import { canSeeDrafts } from './activity-access';
import { ActivityStatus } from './enums/activity-status.enum';
import { ActivityDto } from './models/activity.dto';
import { CreateActivityRequest } from './models/create-activity.request';
import { UpdateActivityRequest } from './models/update-activity.request';

@ApiTags('activities')
@ApiBearerAuth('access-token')
@Controller('activities')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class ActivitiesController {
  constructor(
    private readonly activitiesService: ActivitiesService,
    private readonly rolesService: RolesService,
  ) {}

  @Get()
  @ApiOkResponse({ type: [ActivityDto] })
  @Permissions(PERMISSIONS.ACTIVITY_READ)
  async getAllActivities(
    @Request() req: { user: User },
  ): Promise<ActivityDto[]> {
    const activities = await this.activitiesService.findAll(
      req.user.id,
      this.includeDrafts(req.user),
    );
    return activities;
  }

  @Get(':activityId')
  @ApiOkResponse({ type: ActivityDto })
  @Permissions(PERMISSIONS.ACTIVITY_READ)
  async getActivityById(
    @Param('activityId') activityId: string,
    @Request() req: { user: User },
  ): Promise<ActivityDto> {
    const activity = await this.activitiesService.findByIdWithRegistration(
      activityId,
      req.user.id,
      this.includeDrafts(req.user),
    );
    return activity;
  }

  @Post()
  @ApiCreatedResponse({ type: ActivityDto })
  @Permissions(PERMISSIONS.ACTIVITY_CREATE)
  async createActivity(
    @Body() activityDto: CreateActivityRequest,
    @Request() req: { user: User },
  ): Promise<ActivityDto> {
    const activity = await this.activitiesService.create(
      activityDto,
      req.user.id,
    );
    return activity;
  }

  @Patch(':activityId')
  @ApiOkResponse({ type: ActivityDto })
  @Permissions(PERMISSIONS.ACTIVITY_EDIT)
  async updateActivity(
    @Param('activityId') activityId: string,
    @Body() activityDto: UpdateActivityRequest,
  ): Promise<ActivityDto> {
    const activity = await this.activitiesService.updateActivity(
      activityId,
      activityDto,
    );
    return activity;
  }

  @Delete(':activityId')
  @Permissions(PERMISSIONS.ACTIVITY_DELETE)
  async deleteActivity(@Param('activityId') activityId: string) {
    await this.activitiesService.deleteActivity(activityId);
    return { message: 'Activity deleted.', activityId };
  }

  @Get(':activityId/participants')
  @Permissions(PERMISSIONS.REGISTRATION_READ)
  async getActivityParticipants(
    @Param('activityId') activityId: string,
    @Request() req: { user: User },
  ) {
    const participants = await this.activitiesService.getParticipants(
      activityId,
      this.includeDrafts(req.user),
    );
    return participants;
  }

  @Post(':activityId/participants/:userId/validate')
  @Permissions(PERMISSIONS.ATTENDANCE_VALIDATE)
  async validateParticipantPresence(
    @Param('activityId') activityId: string,
    @Param('userId') userId: string,
  ) {
    await this.activitiesService.validatePresence(activityId, userId, true);
    return {
      message: 'Presence validated.',
      activityId,
      userId,
      isPresent: true,
    };
  }

  @Post(':activityId/participants/:userId/invalidate')
  @Permissions(PERMISSIONS.ATTENDANCE_VALIDATE)
  async invalidateParticipantPresence(
    @Param('activityId') activityId: string,
    @Param('userId') userId: string,
  ) {
    await this.activitiesService.validatePresence(activityId, userId, false);
    return {
      message: 'Absence validated.',
      activityId,
      userId,
      isPresent: false,
    };
  }

  @Delete(':activityId/participants/:userId')
  @Permissions(PERMISSIONS.ATTENDANCE_VALIDATE)
  async deleteParticipantRegistration(
    @Param('activityId') activityId: string,
    @Param('userId') userId: string,
  ) {
    await this.activitiesService.deleteParticipant(activityId, userId);
    return { message: 'Registration deleted.', activityId, userId };
  }

  @Post(':activityId/participants/bulk-add')
  @Permissions(PERMISSIONS.ATTENDANCE_VALIDATE)
  async addParticipantsWithPresence(
    @Param('activityId') activityId: string,
    @Body() payload: { userIds?: string[] },
  ) {
    const userIds = payload.userIds ?? [];
    await this.activitiesService.bulkAddParticipants(activityId, userIds);
    return {
      message: 'Participants added and marked as present.',
      activityId,
      addedUserIds: userIds,
    };
  }

  @Post(':activityId/register')
  @Permissions(PERMISSIONS.REGISTRATION_CREATE)
  async register(
    @Param('activityId') activityId: string,
    @Request() req: { user: User },
  ) {
    const registration = await this.activitiesService.register(
      activityId,
      req.user.id,
      this.includeDrafts(req.user),
    );
    return {
      message: 'Registration confirmed.',
      activityId,
      userId: req.user.id,
      registrationId: registration.id,
      registeredAt: registration.registeredAt,
    };
  }

  @Post(':activityId/unregister')
  @Permissions(PERMISSIONS.REGISTRATION_DELETE)
  async unregister(
    @Param('activityId') activityId: string,
    @Request() req: { user: User },
  ) {
    await this.activitiesService.unregister(
      activityId,
      req.user.id,
      this.includeDrafts(req.user),
    );
    return {
      message: 'Unregistered successfully.',
      activityId,
      userId: req.user.id,
    };
  }

  @Patch(':activityId/status/:activityStatus')
  @ApiOkResponse({ type: ActivityDto })
  @Permissions(PERMISSIONS.ACTIVITY_PUBLISH)
  async updateActivityStatus(
    @Param('activityId') activityId: string,
    @Param('activityStatus') activityStatus: ActivityStatus,
  ): Promise<ActivityDto> {
    const activity = await this.activitiesService.updateStatus(
      activityId,
      activityStatus,
    );
    return activity;
  }

  /** R1: only activity managers see drafts (effective permissions). */
  private includeDrafts(user: User): boolean {
    return canSeeDrafts(this.rolesService.resolvePermissions(user));
  }
}
