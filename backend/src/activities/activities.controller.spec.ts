import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Repository } from 'typeorm';
import { PERMISSIONS_KEY } from '../auth/decorators/permissions.decorator';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { Role } from '../roles/entities/role.entity';
import { RolesService } from '../roles/roles.service';
import { User } from '../users/entities/user.entity';
import { ActivitiesController } from './activities.controller';
import { ActivitiesService } from './activities.service';
import { ActivityStatus } from './enums/activity-status.enum';

// US-004 · C1/C2 — the controller computes includeDrafts from the caller's
// EFFECTIVE permissions (RolesService.resolvePermissions: role + extra −
// denied) and passes it to the service; liste + détail require activity:read.
// The real RolesService.resolvePermissions is used (pure, its repository is
// never touched); users mirror the seed accounts.
describe('ActivitiesController (US-004 C1/C2)', () => {
  const ACTIVITY_ID = 'activity-1';

  const role = (id: string, permissions: string[]): Role => ({
    id,
    label: id,
    permissions,
  });

  const ROLE = {
    candidate: role('candidate', ['activity:read']),
    member: role('member', [
      'activity:read',
      'registration:create',
      'registration:read',
      'registration:delete',
    ]),
    encoder: role('encoder', [
      'activity:read',
      'activity:create',
      'activity:edit',
      'activity:delete',
      'activity:publish',
      'registration:create',
      'registration:read',
      'registration:delete',
      'attendance:validate',
    ]),
  };

  const user = (
    id: string,
    userRole: Role,
    extraPermissions: string[] = [],
    deniedPermissions: string[] = [],
  ): User =>
    ({ id, role: userRole, extraPermissions, deniedPermissions }) as User;

  const USERS = {
    member: user('member', ROLE.member),
    candidate: user('candidate', ROLE.candidate),
    encoder: user('encoder', ROLE.encoder),
    // seed.ts: encoder with activity:delete + activity:publish denied → edit only
    encoderLimite: user(
      'encoder.limite',
      ROLE.encoder,
      [],
      ['activity:delete', 'activity:publish'],
    ),
    // seed.ts: member + activity:create → not a manager
    julieSpecial: user('julie.special', ROLE.member, ['activity:create']),
    // publish without edit (scenario "peut publier sans modifier")
    publishOnly: user('publish.only', ROLE.member, ['activity:publish']),
    // edit granted by role, then denied → not a manager
    editDenied: user(
      'edit.denied',
      ROLE.encoder,
      [],
      ['activity:edit', 'activity:publish'],
    ),
  };

  const CASES: Array<[string, User, boolean]> = [
    ['member', USERS.member, false],
    ['candidate', USERS.candidate, false],
    ['julie.special (activity:create only)', USERS.julieSpecial, false],
    ['encoder (edit + publish)', USERS.encoder, true],
    ['encoder.limite (edit, publish denied)', USERS.encoderLimite, true],
    ['publish without edit', USERS.publishOnly, true],
    ['encoder with edit + publish denied', USERS.editDenied, false],
  ];

  let controller: ActivitiesController;
  let rolesService: RolesService;
  let activitiesService: Record<string, jest.Mock>;

  /**
   * Calls a handler with arguments placed from its Nest parameter metadata
   * (@Param / @Request / @Body), so the test does not depend on the order of
   * the handler parameters chosen by the implementation.
   */
  const invoke = (
    handler: keyof ActivitiesController,
    ctx: {
      req: { user: User };
      params?: Record<string, string>;
      body?: unknown;
    },
  ): Promise<unknown> => {
    const meta = (Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      ActivitiesController,
      handler,
    ) ?? {}) as Record<string, { index: number; data?: string }>;
    const args: unknown[] = [];
    for (const [key, { index, data }] of Object.entries(meta)) {
      const type = Number(key.split(':')[0]);
      if (type === Number(RouteParamtypes.REQUEST)) args[index] = ctx.req;
      else if (type === Number(RouteParamtypes.PARAM))
        args[index] = data ? ctx.params?.[data] : ctx.params;
      else if (type === Number(RouteParamtypes.BODY)) args[index] = ctx.body;
    }
    const fn = controller[handler] as unknown as (
      ...a: unknown[]
    ) => Promise<unknown>;
    return fn.apply(controller, args);
  };

  beforeEach(async () => {
    activitiesService = {
      findAll: jest.fn().mockResolvedValue([]),
      findByIdWithRegistration: jest
        .fn()
        .mockResolvedValue({ id: ACTIVITY_ID }),
      getParticipants: jest.fn().mockResolvedValue([]),
      register: jest
        .fn()
        .mockResolvedValue({ id: 'reg-1', registeredAt: new Date(0) }),
      unregister: jest.fn().mockResolvedValue(undefined),
      validatePresence: jest.fn().mockResolvedValue(undefined),
      bulkAddParticipants: jest.fn().mockResolvedValue(undefined),
      deleteParticipant: jest.fn().mockResolvedValue(undefined),
      updateStatus: jest.fn().mockResolvedValue({ id: ACTIVITY_ID }),
    };
    rolesService = new RolesService({} as Repository<Role>);

    const moduleRef = await Test.createTestingModule({
      controllers: [ActivitiesController],
      providers: [
        { provide: ActivitiesService, useValue: activitiesService },
        { provide: RolesService, useValue: rolesService },
      ],
    }).compile();

    controller = moduleRef.get(ActivitiesController);
  });

  afterEach(() => jest.restoreAllMocks());

  // ------------------------------------------------------------ includeDrafts
  // Scenarios: Un membre ne voit que les activités publiées dans la liste /
  //   Un gestionnaire qui peut modifier sans publier voit les brouillons /
  //   Un utilisateur qui peut publier sans modifier voit les brouillons /
  //   Un créateur sans droit de gestion ne voit pas le brouillon qu'il a créé
  describe('GET /activities → findAll(userId, includeDrafts)', () => {
    it.each(CASES)('%s → includeDrafts = %p', async (_label, u, expected) => {
      const list = [{ id: ACTIVITY_ID }];
      activitiesService.findAll.mockResolvedValue(list);

      const result = await invoke('getAllActivities', { req: { user: u } });

      expect(activitiesService.findAll).toHaveBeenCalledTimes(1);
      expect(activitiesService.findAll).toHaveBeenCalledWith(u.id, expected);
      expect(result).toBe(list);
    });

    it('uses the effective permissions computed by RolesService.resolvePermissions(req.user)', async () => {
      const spy = jest.spyOn(rolesService, 'resolvePermissions');

      await invoke('getAllActivities', { req: { user: USERS.encoderLimite } });

      expect(spy).toHaveBeenCalledWith(USERS.encoderLimite);
    });
  });

  // Scenarios: Un membre ne peut pas consulter le détail d'un brouillon /
  //   Un gestionnaire consulte le détail d'un brouillon
  describe('GET /activities/:id → findByIdWithRegistration(id, userId, includeDrafts)', () => {
    it.each(CASES)('%s → includeDrafts = %p', async (_label, u, expected) => {
      const result = await invoke('getActivityById', {
        req: { user: u },
        params: { activityId: ACTIVITY_ID },
      });

      expect(activitiesService.findByIdWithRegistration).toHaveBeenCalledWith(
        ACTIVITY_ID,
        u.id,
        expected,
      );
      expect(result).toEqual({ id: ACTIVITY_ID });
    });
  });

  // Scenarios: Un membre ne peut pas consulter les participants d'un brouillon /
  //   Un gestionnaire consulte les participants d'un brouillon
  describe('GET /activities/:id/participants → getParticipants(id, includeDrafts)', () => {
    it.each(CASES)('%s → includeDrafts = %p', async (_label, u, expected) => {
      await invoke('getActivityParticipants', {
        req: { user: u },
        params: { activityId: ACTIVITY_ID },
      });

      expect(activitiesService.getParticipants).toHaveBeenCalledWith(
        ACTIVITY_ID,
        expected,
      );
    });
  });

  // Scenarios: Un membre / Un gestionnaire ne peut pas s'inscrire à un brouillon
  describe('POST /activities/:id/register → register(id, userId, includeDrafts)', () => {
    it.each(CASES)('%s → includeDrafts = %p', async (_label, u, expected) => {
      const result = await invoke('register', {
        req: { user: u },
        params: { activityId: ACTIVITY_ID },
      });

      expect(activitiesService.register).toHaveBeenCalledWith(
        ACTIVITY_ID,
        u.id,
        expected,
      );
      expect(result).toMatchObject({
        message: 'Registration confirmed.',
        activityId: ACTIVITY_ID,
        userId: u.id,
        registrationId: 'reg-1',
      });
    });
  });

  // Scenario: Un membre ne peut pas se désinscrire d'un brouillon
  describe('POST /activities/:id/unregister → unregister(id, userId, includeDrafts)', () => {
    it.each(CASES)('%s → includeDrafts = %p', async (_label, u, expected) => {
      const result = await invoke('unregister', {
        req: { user: u },
        params: { activityId: ACTIVITY_ID },
      });

      expect(activitiesService.unregister).toHaveBeenCalledWith(
        ACTIVITY_ID,
        u.id,
        expected,
      );
      expect(result).toMatchObject({ message: 'Unregistered successfully.' });
    });
  });

  describe('unchanged service calls', () => {
    it('validate / invalidate / bulk-add / status keep their signatures (R8 applies to every caller)', async () => {
      const req = { user: USERS.encoder };
      await invoke('validateParticipantPresence', {
        req,
        params: { activityId: ACTIVITY_ID, userId: 'u-2' },
      });
      await invoke('invalidateParticipantPresence', {
        req,
        params: { activityId: ACTIVITY_ID, userId: 'u-2' },
      });
      await invoke('addParticipantsWithPresence', {
        req,
        params: { activityId: ACTIVITY_ID },
        body: { userIds: ['u-2', 'u-3'] },
      });
      await invoke('updateActivityStatus', {
        req,
        params: { activityId: ACTIVITY_ID, activityStatus: 'draft' },
      });

      expect(activitiesService.validatePresence).toHaveBeenNthCalledWith(
        1,
        ACTIVITY_ID,
        'u-2',
        true,
      );
      expect(activitiesService.validatePresence).toHaveBeenNthCalledWith(
        2,
        ACTIVITY_ID,
        'u-2',
        false,
      );
      expect(activitiesService.bulkAddParticipants).toHaveBeenCalledWith(
        ACTIVITY_ID,
        ['u-2', 'u-3'],
      );
      expect(activitiesService.updateStatus).toHaveBeenCalledWith(
        ACTIVITY_ID,
        ActivityStatus.DRAFT,
      );
    });
  });

  // ------------------------------------------------------------- permissions
  // Scenario: Sans activity:read, la liste et le détail sont refusés
  describe('@Permissions metadata (R3)', () => {
    const permissionsOf = (handler: keyof ActivitiesController): unknown =>
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ActivitiesController.prototype[handler],
      );

    it.each([
      ['getAllActivities', ['activity:read']],
      ['getActivityById', ['activity:read']],
      // unchanged routes
      ['createActivity', ['activity:create']],
      ['updateActivity', ['activity:edit']],
      ['deleteActivity', ['activity:delete']],
      ['getActivityParticipants', ['registration:read']],
      ['validateParticipantPresence', ['attendance:validate']],
      ['invalidateParticipantPresence', ['attendance:validate']],
      ['deleteParticipantRegistration', ['attendance:validate']],
      ['addParticipantsWithPresence', ['attendance:validate']],
      ['register', ['registration:create']],
      ['unregister', ['registration:delete']],
      ['updateActivityStatus', ['activity:publish']],
    ] as Array<[keyof ActivitiesController, string[]]>)(
      '%s requires %j',
      (handler, expected) => {
        expect(permissionsOf(handler)).toEqual(expected);
      },
    );

    const contextFor = (
      handler: keyof ActivitiesController,
      u: User,
    ): ExecutionContext =>
      ({
        getHandler: () => ActivitiesController.prototype[handler],
        getClass: () => ActivitiesController,
        switchToHttp: () => ({ getRequest: () => ({ user: u }) }),
      }) as unknown as ExecutionContext;

    it.each(['getAllActivities', 'getActivityById'] as const)(
      'PermissionsGuard refuses %s without activity:read (existing 401 "Missing permission: activity:read")',
      (handler) => {
        const guard = new PermissionsGuard(new Reflector(), rolesService);
        const noRead = user('no-read', ROLE.member, [], ['activity:read']);

        expect(() => guard.canActivate(contextFor(handler, noRead))).toThrow(
          UnauthorizedException,
        );
        expect(() => guard.canActivate(contextFor(handler, noRead))).toThrow(
          'Missing permission: activity:read',
        );
      },
    );

    it.each(['getAllActivities', 'getActivityById'] as const)(
      'PermissionsGuard lets a member (activity:read) reach %s',
      (handler) => {
        const guard = new PermissionsGuard(new Reflector(), rolesService);

        expect(guard.canActivate(contextFor(handler, USERS.member))).toBe(true);
      },
    );
  });
});
