import {
  BadRequestException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { getMetadataArgsStorage, QueryFailedError } from 'typeorm';
import { ActivitiesService } from './activities.service';
import { Activity } from './entities/activity.entity';
import { AttendanceValidation } from './entities/attendance-validation.entity';
import { Registration } from './entities/registration.entity';
import { ActivityStatus } from './enums/activity-status.enum';
import { CreateActivityRequest } from './models/create-activity.request';

// US-002 · C4 — ActivitiesService tolerates a concurrent duplicate write (D2:
// responses unchanged). D6 = A: no database. The fake repositories below play
// the role of the C1 unique index (activityId, userId); races are forced
// deterministically with a 2-slot barrier on the first two getOne() calls.
//
// US-004 · C2/C3 — draft visibility (R1, R2, R11), "not published" refusals
// (R6, R8), unpublish refusal (R10). The fake activities repository applies
// `where.status` in memory and reads activities from a Map; the fake
// registration / attendance repositories also answer getCount / getMany /
// getRawMany / getRawOne. US-002 tests are adapted: the default activity is
// PUBLISHED and register / unregister receive includeDrafts = false (member).
describe('ActivitiesService', () => {
  const NOW = Date.UTC(2026, 10, 30, 10, 0, 0);
  const DAY = 24 * 60 * 60 * 1000;
  const ACTIVITY_ID = 'activity-1';
  const DRAFT_ID = 'activity-42'; // neutral id: the 404 body must not say "draft"
  const MISSING_ID = 'activity-missing';
  const USER_ID = 'user-1';
  const DEADLINE_MESSAGE = 'The registration deadline has passed.';
  const UNREGISTER_DEADLINE_MESSAGE = 'The unregistration deadline has passed.';
  const PAST_MODIFY_MESSAGE = 'A past activity cannot be modified.';
  const NOT_PUBLISHED_CODE = 'ACTIVITY_NOT_PUBLISHED';
  const HAS_PARTICIPATIONS_CODE = 'ACTIVITY_HAS_PARTICIPATIONS';
  const MEMBER = false; // includeDrafts for a non-manager
  const MANAGER = true; // includeDrafts for a manager (C1)

  // ---------------------------------------------------------------- helpers
  const duplicateError = (): QueryFailedError =>
    new QueryFailedError(
      'INSERT INTO ...',
      [],
      Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' }),
    );
  const foreignKeyError = (): QueryFailedError =>
    new QueryFailedError(
      'INSERT INTO ...',
      [],
      Object.assign(new Error('FK'), { code: 'ER_NO_REFERENCED_ROW_2' }),
    );

  /** Resolves to the rejection reason; fails the test if `promise` resolves. */
  const rejectionOf = async (promise: Promise<unknown>): Promise<unknown> => {
    try {
      await promise;
    } catch (error) {
      return error;
    }
    throw new Error('Expected the call to be rejected, but it resolved.');
  };

  /** Full serialisable body of an HttpException (what the filter sends). */
  const bodyOf = (error: unknown): Record<string, unknown> => {
    expect(error).toBeInstanceOf(HttpException);
    const response = (error as HttpException).getResponse();
    return typeof response === 'string'
      ? { message: response }
      : (response as Record<string, unknown>);
  };

  const expectNotPublished = (error: unknown): void => {
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as HttpException).getStatus()).toBe(400);
    expect(bodyOf(error)).toMatchObject({
      statusCode: 400,
      code: NOT_PUBLISHED_CODE,
    });
  };

  const expectHasParticipations = (error: unknown): void => {
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as HttpException).getStatus()).toBe(400);
    expect(bodyOf(error)).toMatchObject({
      statusCode: 400,
      code: HAS_PARTICIPATIONS_CODE,
    });
  };

  const expectNotFound = (error: unknown, id: string): void => {
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as HttpException).getStatus()).toBe(404);
    expect((error as Error).message).toBe(`Activity ${id} not found`);
    expect(bodyOf(error)).not.toHaveProperty('code');
  };

  type Barrier = { arrive: () => Promise<void>; arrived: () => number };

  /** The first `size` callers wait until all of them have arrived. */
  const createBarrier = (size: number): Barrier => {
    let count = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    return {
      arrive: async () => {
        count += 1;
        if (count === size) release();
        if (count <= size) await gate;
      },
      arrived: () => count,
    };
  };

  type Row = {
    id?: string;
    activity?: { id: string };
    user?: { id: string; firstName?: string; lastName?: string };
    isPresent?: boolean;
    registeredAt?: Date;
    validatedAt?: Date;
  };
  type Params = {
    activityId?: string;
    userId?: string;
    activityIds?: string[];
  };
  type UpdateRecord = { target: unknown; values: Partial<Row>; params: Params };

  /** In-memory repository with a unique key on (activityId, userId). */
  class FakeUniqueRepository {
    readonly rows = new Map<string, Row>();
    readonly updates: UpdateRecord[] = [];
    barrier: Barrier | null = null;
    private seq = 0;

    constructor(private readonly dateField: 'registeredAt' | 'validatedAt') {}

    static key(activityId?: string, userId?: string): string {
      return `${activityId}|${userId}`;
    }

    seed(row: Omit<Row, 'id'> & { id?: string }): Row {
      this.seq += 1;
      const stored: Row = {
        id: row.id ?? `seed-${this.seq}`,
        [this.dateField]: new Date(NOW - DAY + this.seq),
        ...row,
      };
      this.rows.set(
        FakeUniqueRepository.key(stored.activity?.id, stored.user?.id),
        stored,
      );
      return stored;
    }

    rowFor(activityId: string, userId: string): Row | undefined {
      return this.rows.get(FakeUniqueRepository.key(activityId, userId));
    }

    /** Rows matching the accumulated where-parameters (activity, user, IN list). */
    private matching(params: Params): Row[] {
      return [...this.rows.values()].filter(
        (row) =>
          (params.activityId === undefined ||
            row.activity?.id === params.activityId) &&
          (params.activityIds === undefined ||
            params.activityIds.includes(row.activity?.id ?? '')) &&
          (params.userId === undefined || row.user?.id === params.userId),
      );
    }

    create = jest.fn((data: Row): Row => ({ ...data }));

    save = jest.fn((entity: Row): Promise<Row> => {
      if (entity.id) {
        const current = [...this.rows.values()].find((r) => r.id === entity.id);
        if (current) Object.assign(current, entity);
        return Promise.resolve(entity);
      }
      const key = FakeUniqueRepository.key(
        entity.activity?.id,
        entity.user?.id,
      );
      if (this.rows.has(key)) return Promise.reject(duplicateError());
      this.seq += 1;
      entity.id = `row-${this.seq}`;
      entity[this.dateField] = new Date(NOW + this.seq);
      this.rows.set(key, { ...entity });
      return Promise.resolve(entity);
    });

    getOneCalls = 0;

    createQueryBuilder = jest.fn(() => {
      const params: Params = {};
      let mode: 'select' | 'update' | 'delete' = 'select';
      let target: unknown;
      let values: Partial<Row> = {};
      const qb = {
        where: (_c: string, p?: Params) => (Object.assign(params, p), qb),
        andWhere: (_c: string, p?: Params) => (Object.assign(params, p), qb),
        leftJoin: () => qb,
        leftJoinAndSelect: () => qb,
        select: () => qb,
        addSelect: () => qb,
        from: () => qb,
        update: (t?: unknown) => ((mode = 'update'), (target = t), qb),
        delete: () => ((mode = 'delete'), qb),
        set: (v: Partial<Row>) => ((values = v), qb),
        getOne: async (): Promise<Row | null> => {
          this.getOneCalls += 1;
          // Read BEFORE waiting: both racers see the pre-insert state.
          const found = this.rows.get(
            FakeUniqueRepository.key(params.activityId, params.userId),
          );
          const snapshot = found ? { ...found } : null;
          if (this.barrier) await this.barrier.arrive();
          return snapshot;
        },
        getCount: (): Promise<number> =>
          Promise.resolve(this.matching(params).length),
        getMany: (): Promise<Row[]> =>
          Promise.resolve(this.matching(params).map((row) => ({ ...row }))),
        getRawMany: (): Promise<Record<string, unknown>[]> =>
          Promise.resolve(
            this.matching(params).map((row) => ({
              id: row.id,
              activityId: row.activity?.id,
              [this.dateField]: row[this.dateField],
            })),
          ),
        getRawOne: (): Promise<Record<string, unknown> | undefined> => {
          const [row] = this.matching(params);
          return Promise.resolve(
            row
              ? {
                  id: row.id,
                  activityId: row.activity?.id,
                  [this.dateField]: row[this.dateField],
                }
              : undefined,
          );
        },
        execute: (): Promise<{ affected: number }> => {
          const key = FakeUniqueRepository.key(
            params.activityId,
            params.userId,
          );
          const row = this.rows.get(key);
          if (mode === 'update') {
            this.updates.push({
              target,
              values: { ...values },
              params: { ...params },
            });
            if (row) Object.assign(row, values);
          } else if (mode === 'delete') {
            this.rows.delete(key);
          }
          return Promise.resolve({ affected: row ? 1 : 0 });
        },
      };
      return qb;
    });
  }

  type StoredActivity = Partial<Activity> & { id: string };
  type FindOptions = { where?: { status?: ActivityStatus } };

  // ------------------------------------------------------------------ setup
  let service: ActivitiesService;
  let activities: Map<string, StoredActivity>;
  let activitiesRepository: {
    find: jest.Mock;
    findOne: jest.Mock;
    findOneBy: jest.Mock;
    save: jest.Mock;
    create: jest.Mock;
  };
  let registrations: FakeUniqueRepository;
  let attendance: FakeUniqueRepository;

  const futureActivity = (
    overrides: Partial<Activity> = {},
  ): StoredActivity => ({
    id: ACTIVITY_ID,
    title: 'Activity',
    description: 'Description',
    location: 'Mons',
    datetime: new Date(NOW + DAY),
    points: 10,
    status: ActivityStatus.PUBLISHED,
    requiresRegistration: true,
    requiresAttendanceValidation: true,
    ...overrides,
  });

  /** Stores (or replaces) an activity in the fake table. */
  const putActivity = (overrides: Partial<Activity> = {}): StoredActivity => {
    const stored = futureActivity(overrides);
    activities.set(stored.id, stored);
    return stored;
  };

  const putDraft = (overrides: Partial<Activity> = {}): StoredActivity =>
    putActivity({
      id: DRAFT_ID,
      title: 'Assemblée générale ordinaire',
      status: ActivityStatus.DRAFT,
      ...overrides,
    });

  const participant = (userId: string) => ({
    id: userId,
    firstName: `First-${userId}`,
    lastName: `Last-${userId}`,
  });

  beforeEach(async () => {
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    activities = new Map();
    putActivity();
    let createdSeq = 0;
    activitiesRepository = {
      find: jest.fn((options?: FindOptions) =>
        Promise.resolve(
          [...activities.values()]
            .filter(
              (a) =>
                options?.where?.status === undefined ||
                a.status === options.where.status,
            )
            .map((a) => ({ ...a })),
        ),
      ),
      findOne: jest.fn((options: { where: { id: string } }) => {
        const found = activities.get(options.where.id);
        return Promise.resolve(found ? { ...found } : null);
      }),
      findOneBy: jest.fn((where: { id: string }) => {
        const found = activities.get(where.id);
        return Promise.resolve(found ? { ...found } : null);
      }),
      // Plays the database: applies the column default `status = draft`.
      save: jest.fn((entity: Partial<Activity>) => {
        createdSeq += 1;
        const stored: StoredActivity = {
          ...entity,
          id: entity.id ?? `created-${createdSeq}`,
          status: entity.status ?? ActivityStatus.DRAFT,
        };
        activities.set(stored.id, stored);
        return Promise.resolve({ ...stored });
      }),
      create: jest.fn((data: Partial<Activity>) => ({ ...data })),
    };
    registrations = new FakeUniqueRepository('registeredAt');
    attendance = new FakeUniqueRepository('validatedAt');

    const moduleRef = await Test.createTestingModule({
      providers: [
        ActivitiesService,
        {
          provide: getRepositoryToken(Activity),
          useValue: activitiesRepository,
        },
        { provide: getRepositoryToken(Registration), useValue: registrations },
        {
          provide: getRepositoryToken(AttendanceValidation),
          useValue: attendance,
        },
      ],
    }).compile();

    service = moduleRef.get(ActivitiesService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ===================================================== US-002 (adapted)

  // --------------------------------------------------------------- register
  describe('register (US-002 C4)', () => {
    // Scenario: Deux demandes d'inscription simultanées ne créent qu'une inscription
    it('two simultaneous registrations create one row and both return the same registration', async () => {
      registrations.barrier = createBarrier(2);

      const [first, second] = await Promise.all([
        service.register(ACTIVITY_ID, USER_ID, MEMBER),
        service.register(ACTIVITY_ID, USER_ID, MEMBER),
      ]);

      expect(registrations.barrier.arrived()).toBeGreaterThanOrEqual(2);
      expect(registrations.save).toHaveBeenCalledTimes(2); // the race really happened
      expect(registrations.rows.size).toBe(1);
      const stored = registrations.rowFor(ACTIVITY_ID, USER_ID);
      expect(first.id).toBe(stored?.id);
      expect(second.id).toBe(first.id);
      expect(second.registeredAt).toEqual(first.registeredAt);
    });

    // Scenario: Une inscription répétée renvoie l'inscription existante
    it('a repeated registration returns the original one untouched, without writing', async () => {
      const original = registrations.seed({
        id: 'reg-original',
        activity: { id: ACTIVITY_ID },
        user: { id: USER_ID },
        registeredAt: new Date(NOW - 3 * DAY),
      });

      const result = await service.register(ACTIVITY_ID, USER_ID, MEMBER);

      expect(result.id).toBe('reg-original');
      expect(result.registeredAt).toEqual(original.registeredAt);
      expect(registrations.save).not.toHaveBeenCalled();
      expect(registrations.rows.size).toBe(1);
    });

    // Scenario: Les refus d'inscription existants sont inchangés
    it('refuses a past activity with 400 "The registration deadline has passed." and creates nothing', async () => {
      putActivity({ datetime: new Date(NOW - DAY) });

      const call = service.register(ACTIVITY_ID, USER_ID, MEMBER);

      await expect(call).rejects.toBeInstanceOf(BadRequestException);
      await expect(call).rejects.toThrow(DEADLINE_MESSAGE);
      expect(registrations.save).not.toHaveBeenCalled();
      expect(registrations.rows.size).toBe(0);
    });

    it('still refuses (400) an activity that does not require registration', async () => {
      putActivity({ requiresRegistration: false });

      await expect(
        service.register(ACTIVITY_ID, USER_ID, MEMBER),
      ).rejects.toThrow(BadRequestException);
      expect(registrations.save).not.toHaveBeenCalled();
    });

    it('rethrows a non-duplicate database error as is (FK violation)', async () => {
      const error = foreignKeyError();
      registrations.save.mockRejectedValueOnce(error);

      await expect(service.register(ACTIVITY_ID, USER_ID, MEMBER)).rejects.toBe(
        error,
      );
    });

    it('rethrows a plain Error from save as is', async () => {
      const error = new Error('boom');
      registrations.save.mockRejectedValueOnce(error);

      await expect(service.register(ACTIVITY_ID, USER_ID, MEMBER)).rejects.toBe(
        error,
      );
    });

    // R3 — duplicate, then the winner disappeared (concurrent unregister)
    it('rethrows the original duplicate error when the re-read finds nothing', async () => {
      const error = duplicateError();
      registrations.save.mockRejectedValueOnce(error);

      await expect(service.register(ACTIVITY_ID, USER_ID, MEMBER)).rejects.toBe(
        error,
      );
    });

    // Scenario: La désinscription fonctionne après la migration
    it('unregister removes registration and attendance, then re-registration creates a new row', async () => {
      registrations.seed({
        id: 'reg-old',
        activity: { id: ACTIVITY_ID },
        user: { id: USER_ID },
      });
      attendance.seed({
        activity: { id: ACTIVITY_ID },
        user: { id: USER_ID },
        isPresent: true,
      });

      await service.unregister(ACTIVITY_ID, USER_ID, MEMBER);

      expect(registrations.rowFor(ACTIVITY_ID, USER_ID)).toBeUndefined();
      expect(attendance.rowFor(ACTIVITY_ID, USER_ID)).toBeUndefined();

      const again = await service.register(ACTIVITY_ID, USER_ID, MEMBER);

      expect(again.id).toBeDefined();
      expect(again.id).not.toBe('reg-old');
      expect(registrations.rows.size).toBe(1);
      expect(registrations.rowFor(ACTIVITY_ID, USER_ID)?.id).toBe(again.id);
    });
  });

  // -------------------------------------------------------- validatePresence
  describe('validatePresence (US-002 C4)', () => {
    // Scenario: Deux validations de présence simultanées ne créent qu'une présence
    it('two simultaneous validations create one row marked present, both succeed', async () => {
      attendance.barrier = createBarrier(2);

      await expect(
        Promise.all([
          service.validatePresence(ACTIVITY_ID, USER_ID, true),
          service.validatePresence(ACTIVITY_ID, USER_ID, true),
        ]),
      ).resolves.toEqual([undefined, undefined]);

      expect(attendance.save).toHaveBeenCalledTimes(2); // the race really happened
      expect(attendance.rows.size).toBe(1);
      expect(attendance.rowFor(ACTIVITY_ID, USER_ID)?.isPresent).toBe(true);
    });

    // Scenario: Une validation et une invalidation simultanées laissent une seule présence
    it.each([
      [true, false],
      [false, true],
    ])(
      'simultaneous %p then %p: one row, the loser applies a targeted UPDATE with its own value',
      async (winnerValue, loserValue) => {
        attendance.barrier = createBarrier(2);

        await expect(
          Promise.all([
            service.validatePresence(ACTIVITY_ID, USER_ID, winnerValue),
            service.validatePresence(ACTIVITY_ID, USER_ID, loserValue),
          ]),
        ).resolves.toEqual([undefined, undefined]);

        expect(attendance.rows.size).toBe(1);
        expect(attendance.updates).toEqual([
          {
            target: AttendanceValidation,
            values: { isPresent: loserValue },
            params: { activityId: ACTIVITY_ID, userId: USER_ID },
          },
        ]);
        // Value = the last write processed (the loser's UPDATE).
        expect(attendance.rowFor(ACTIVITY_ID, USER_ID)?.isPresent).toBe(
          loserValue,
        );
      },
    );

    it('updates an existing attendance in place (unchanged behaviour)', async () => {
      attendance.seed({
        id: 'att-1',
        activity: { id: ACTIVITY_ID },
        user: { id: USER_ID },
        isPresent: true,
      });

      await service.validatePresence(ACTIVITY_ID, USER_ID, false);

      expect(attendance.save).toHaveBeenCalledTimes(1);
      expect(attendance.save.mock.calls[0][0]).toMatchObject({
        id: 'att-1',
        isPresent: false,
      });
      expect(attendance.rows.size).toBe(1);
      expect(attendance.rowFor(ACTIVITY_ID, USER_ID)?.isPresent).toBe(false);
    });

    it('still refuses (400) an activity that does not require attendance validation', async () => {
      putActivity({ requiresAttendanceValidation: false });

      await expect(
        service.validatePresence(ACTIVITY_ID, USER_ID, true),
      ).rejects.toThrow(BadRequestException);
      expect(attendance.save).not.toHaveBeenCalled();
    });

    it('rethrows a non-duplicate database error as is and does not run the fallback UPDATE', async () => {
      const error = foreignKeyError();
      attendance.save.mockRejectedValueOnce(error);

      await expect(
        service.validatePresence(ACTIVITY_ID, USER_ID, true),
      ).rejects.toBe(error);
      expect(attendance.updates).toEqual([]);
    });

    it('rethrows a plain Error from save as is', async () => {
      const error = new Error('boom');
      attendance.save.mockRejectedValueOnce(error);

      await expect(
        service.validatePresence(ACTIVITY_ID, USER_ID, true),
      ).rejects.toBe(error);
      expect(attendance.updates).toEqual([]);
    });
  });

  // ----------------------------------------------------- bulkAddParticipants
  describe('bulkAddParticipants (US-002 C4)', () => {
    // Scenario: Un ajout groupé simultané à une validation individuelle ne crée pas de doublon
    it('bulk add wins the race, individual validation loses: one row, both succeed', async () => {
      attendance.barrier = createBarrier(2);

      await expect(
        Promise.all([
          service.bulkAddParticipants(ACTIVITY_ID, [USER_ID]),
          service.validatePresence(ACTIVITY_ID, USER_ID, false),
        ]),
      ).resolves.toEqual([undefined, undefined]);

      expect(attendance.save).toHaveBeenCalledTimes(2);
      expect(attendance.rows.size).toBe(1);
      expect(attendance.rowFor(ACTIVITY_ID, USER_ID)?.isPresent).toBe(false);
    });

    it('individual validation wins the race, bulk add loses: one row left as the winner wrote it, both succeed', async () => {
      attendance.barrier = createBarrier(2);

      await expect(
        Promise.all([
          service.validatePresence(ACTIVITY_ID, USER_ID, false),
          service.bulkAddParticipants(ACTIVITY_ID, [USER_ID]),
        ]),
      ).resolves.toEqual([undefined, undefined]);

      expect(attendance.save).toHaveBeenCalledTimes(2);
      expect(attendance.rows.size).toBe(1);
      expect(attendance.rowFor(ACTIVITY_ID, USER_ID)?.isPresent).toBe(false);
    });

    // Scenario: Une personne listée deux fois dans un ajout groupé n'est ajoutée qu'une fois
    it('a person listed twice is looked up and saved once, as present', async () => {
      await service.bulkAddParticipants(ACTIVITY_ID, [USER_ID, USER_ID]);

      expect(attendance.save).toHaveBeenCalledTimes(1);
      expect(attendance.getOneCalls).toBe(1); // C4: new Set(userIds)
      expect(attendance.rows.size).toBe(1);
      expect(attendance.rowFor(ACTIVITY_ID, USER_ID)?.isPresent).toBe(true);
    });

    // Scenario: L'ajout groupé ne modifie pas une présence déjà enregistrée
    it('leaves an existing "absent" attendance untouched', async () => {
      attendance.seed({
        id: 'att-absent',
        activity: { id: ACTIVITY_ID },
        user: { id: USER_ID },
        isPresent: false,
      });

      await service.bulkAddParticipants(ACTIVITY_ID, [USER_ID]);

      expect(attendance.save).not.toHaveBeenCalled();
      expect(attendance.updates).toEqual([]);
      expect(attendance.rows.size).toBe(1);
      expect(attendance.rowFor(ACTIVITY_ID, USER_ID)).toMatchObject({
        id: 'att-absent',
        isPresent: false,
      });
    });

    it('creates missing people as present and keeps going after a concurrent duplicate', async () => {
      attendance.save.mockRejectedValueOnce(duplicateError());

      await expect(
        service.bulkAddParticipants(ACTIVITY_ID, [USER_ID, 'user-2']),
      ).resolves.toBeUndefined();

      expect(attendance.save).toHaveBeenCalledTimes(2);
      expect(attendance.rowFor(ACTIVITY_ID, 'user-2')?.isPresent).toBe(true);
      expect(attendance.updates).toEqual([]);
    });

    it('rethrows a non-duplicate database error as is', async () => {
      const error = foreignKeyError();
      attendance.save.mockRejectedValueOnce(error);

      await expect(
        service.bulkAddParticipants(ACTIVITY_ID, [USER_ID]),
      ).rejects.toBe(error);
    });

    it('rethrows a plain Error from save as is', async () => {
      const error = new Error('boom');
      attendance.save.mockRejectedValueOnce(error);

      await expect(
        service.bulkAddParticipants(ACTIVITY_ID, [USER_ID]),
      ).rejects.toBe(error);
    });
  });

  // ============================================================== US-004

  // ------------------------------------------------------------- findAll
  describe('findAll (US-004 C2 · R1)', () => {
    beforeEach(() => {
      putActivity({
        id: 'published-1',
        title: 'Messe de Pâques à la gériatrie',
      });
      putDraft();
    });

    // Scenario: Un membre ne voit que les activités publiées dans la liste
    it('a member (includeDrafts = false) only gets published activities', async () => {
      const list = await service.findAll(USER_ID, MEMBER);
      const titles = list.map((a) => a.title);

      expect(titles).toContain('Messe de Pâques à la gériatrie');
      expect(titles).not.toContain('Assemblée générale ordinaire');
      expect(new Set(list.map((a) => a.status))).toEqual(
        new Set([ActivityStatus.PUBLISHED]),
      );
    });

    it('filters in the query (WHERE status = published), not in memory', async () => {
      await service.findAll(USER_ID, MEMBER);

      expect(activitiesRepository.find).toHaveBeenCalledTimes(1);
      expect(activitiesRepository.find).toHaveBeenCalledWith({
        where: { status: ActivityStatus.PUBLISHED },
      });
    });

    // Scenario: Un gestionnaire qui peut modifier sans publier voit les brouillons
    // Scenario: Un utilisateur qui peut publier sans modifier voit les brouillons
    // (the edit-only / publish-only → includeDrafts = true mapping is in the controller spec)
    it('a manager (includeDrafts = true) gets published activities and drafts, drafts flagged "draft"', async () => {
      const list = await service.findAll(USER_ID, MANAGER);

      expect(list.map((a) => a.id).sort()).toEqual(
        [ACTIVITY_ID, 'published-1', DRAFT_ID].sort(),
      );
      expect(list.find((a) => a.id === DRAFT_ID)?.status).toBe(
        ActivityStatus.DRAFT,
      );
      const [[options]] = activitiesRepository.find.mock.calls as [
        [FindOptions | undefined],
      ];
      expect(options?.where?.status).toBeUndefined();
    });

    // Scenario: Un membre s'inscrit toujours à une activité publiée
    it('a member registers to a published future activity and the list shows them registered', async () => {
      const registration = await service.register(
        'published-1',
        USER_ID,
        MEMBER,
      );

      expect(registration.id).toBeDefined();
      expect(registrations.rowFor('published-1', USER_ID)).toBeDefined();

      const list = await service.findAll(USER_ID, MEMBER);
      const registered = list.find((a) => a.id === 'published-1');
      expect(registered?.isRegistered).toBe(true);
      expect(registered?.registeredAt).toEqual(registration.registeredAt);
      expect(list.find((a) => a.id === ACTIVITY_ID)?.isRegistered).toBe(false);
    });
  });

  // ------------------------------------------------ findByIdWithRegistration
  describe('findByIdWithRegistration (US-004 C2 · R2)', () => {
    // Scenario: Un membre ne peut pas consulter le détail d'un brouillon
    it('a member asking for a draft gets 404 and no draft data', async () => {
      putDraft();

      const error = await rejectionOf(
        service.findByIdWithRegistration(DRAFT_ID, USER_ID, MEMBER),
      );

      expectNotFound(error, DRAFT_ID);
      const serialised = JSON.stringify(bodyOf(error));
      expect(serialised).not.toContain('Assemblée');
      expect(serialised.toLowerCase()).not.toContain('draft');
    });

    // Scenario: Un brouillon est indiscernable d'une activité inexistante
    it('the 404 for a draft is identical to the 404 for a missing activity (same id)', async () => {
      putDraft();
      const draftError = await rejectionOf(
        service.findByIdWithRegistration(DRAFT_ID, USER_ID, MEMBER),
      );
      const readsForDraft = activitiesRepository.findOne.mock.calls.length;

      activities.delete(DRAFT_ID);
      activitiesRepository.findOne.mockClear();
      const missingError = await rejectionOf(
        service.findByIdWithRegistration(DRAFT_ID, USER_ID, MEMBER),
      );

      expect(draftError).toBeInstanceOf(NotFoundException);
      expect(missingError).toBeInstanceOf(NotFoundException);
      expect((draftError as Error).constructor).toBe(
        (missingError as Error).constructor,
      );
      expect(bodyOf(draftError)).toEqual(bodyOf(missingError));
      expect((draftError as Error).message).toBe(
        (missingError as Error).message,
      );
      // Same number of reads in both cases (no timing difference, §5 NFR).
      expect(activitiesRepository.findOne.mock.calls.length).toBe(
        readsForDraft,
      );
    });

    it('a missing activity still answers 404 "Activity <id> not found" to everyone', async () => {
      expectNotFound(
        await rejectionOf(
          service.findByIdWithRegistration(MISSING_ID, USER_ID, MEMBER),
        ),
        MISSING_ID,
      );
      expectNotFound(
        await rejectionOf(
          service.findByIdWithRegistration(MISSING_ID, USER_ID, MANAGER),
        ),
        MISSING_ID,
      );
    });

    // Scenario: Un gestionnaire consulte le détail d'un brouillon
    it('a manager gets the draft detail', async () => {
      putDraft();

      const detail = await service.findByIdWithRegistration(
        DRAFT_ID,
        USER_ID,
        MANAGER,
      );

      expect(detail).toMatchObject({
        id: DRAFT_ID,
        title: 'Assemblée générale ordinaire',
        status: ActivityStatus.DRAFT,
        isRegistered: false,
        registeredAt: null,
      });
    });

    it('a member still gets a published activity with isRegistered / registeredAt (unchanged)', async () => {
      const reg = registrations.seed({
        activity: { id: ACTIVITY_ID },
        user: { id: USER_ID },
      });

      const detail = await service.findByIdWithRegistration(
        ACTIVITY_ID,
        USER_ID,
        MEMBER,
      );

      expect(detail).toMatchObject({
        id: ACTIVITY_ID,
        status: ActivityStatus.PUBLISHED,
        isRegistered: true,
      });
      expect(detail.registeredAt).toEqual(reg.registeredAt);
    });
  });

  // --------------------------------------------------- create (julie.special)
  describe('create without status (US-004 · julie.special)', () => {
    // Scenario: Un créateur sans droit de gestion ne voit pas le brouillon qu'il a créé
    it('the Activity.status column defaults to draft', () => {
      const column = getMetadataArgsStorage().columns.find(
        (c) => c.target === Activity && c.propertyName === 'status',
      );
      expect(column?.options.default).toBe(ActivityStatus.DRAFT);
    });

    it('an activity created without status is a draft, hidden from its non-manager creator (list + 404 detail)', async () => {
      const request: CreateActivityRequest = {
        title: 'Créée par Julie',
        description: 'Description',
        datetime: new Date(NOW + 2 * DAY),
        points: 1,
        location: 'Mons',
      };

      const created = await service.create(request, 'julie-special');

      // The service does not force a status: the DB default (draft) applies.
      const [[saved]] = activitiesRepository.save.mock.calls as [
        [Partial<Activity>],
      ];
      expect(saved.status).toBeUndefined();
      expect(saved.createdById).toBe('julie-special');
      expect(created.status).toBe(ActivityStatus.DRAFT);

      const list = await service.findAll('julie-special', MEMBER);
      expect(list.map((a) => a.id)).not.toContain(created.id);

      expectNotFound(
        await rejectionOf(
          service.findByIdWithRegistration(created.id, 'julie-special', MEMBER),
        ),
        created.id,
      );
    });
  });

  // --------------------------------------------------------- register (US-004)
  describe('register on a draft (US-004 C2 · R2, R6, R7)', () => {
    // Scenario: Un membre ne peut pas s'inscrire à un brouillon
    it('a member registering to a future draft requiring registration gets 404 and nothing is stored', async () => {
      putDraft();

      const error = await rejectionOf(
        service.register(DRAFT_ID, USER_ID, MEMBER),
      );

      expectNotFound(error, DRAFT_ID);
      expect(registrations.save).not.toHaveBeenCalled();
      expect(registrations.rowFor(DRAFT_ID, USER_ID)).toBeUndefined();
    });

    // Scenario: Le refus d'un brouillon passe avant les autres refus d'inscription
    it('member: the 404 wins over "past" and "does not require registration"', async () => {
      putDraft({
        datetime: new Date(NOW - DAY),
        requiresRegistration: false,
      });

      const error = await rejectionOf(
        service.register(DRAFT_ID, USER_ID, MEMBER),
      );

      expectNotFound(error, DRAFT_ID);
      const text = JSON.stringify(bodyOf(error)).toLowerCase();
      expect(text).not.toContain('deadline');
      expect(text).not.toContain('require');
      expect(registrations.save).not.toHaveBeenCalled();
    });

    it('member: the 404 for a draft equals the 404 for a missing activity', async () => {
      putDraft();
      const draftError = await rejectionOf(
        service.register(DRAFT_ID, USER_ID, MEMBER),
      );
      activities.delete(DRAFT_ID);
      const missingError = await rejectionOf(
        service.register(DRAFT_ID, USER_ID, MEMBER),
      );

      expect(bodyOf(draftError)).toEqual(bodyOf(missingError));
    });

    // Scenario: Un gestionnaire ne peut pas s'inscrire à un brouillon
    it('a manager registering to a future draft gets 400 ACTIVITY_NOT_PUBLISHED and nothing is stored', async () => {
      putDraft();

      const error = await rejectionOf(
        service.register(DRAFT_ID, USER_ID, MANAGER),
      );

      expectNotPublished(error);
      expect(bodyOf(error).message).toBe('The activity is not published.');
      expect(registrations.save).not.toHaveBeenCalled();
      expect(registrations.rowFor(DRAFT_ID, USER_ID)).toBeUndefined();
    });

    // Scenario: Le refus « activité non publiée » passe avant les autres refus d'inscription
    it('manager: ACTIVITY_NOT_PUBLISHED wins over "past" and "does not require registration"', async () => {
      putDraft({
        datetime: new Date(NOW - DAY),
        requiresRegistration: false,
      });

      const error = await rejectionOf(
        service.register(DRAFT_ID, USER_ID, MANAGER),
      );

      expectNotPublished(error);
      const text = JSON.stringify(bodyOf(error)).toLowerCase();
      expect(text).not.toContain('deadline');
      expect(text).not.toContain('require');
      expect(registrations.save).not.toHaveBeenCalled();
    });

    it('manager: a missing activity still answers 404 before anything else', async () => {
      expectNotFound(
        await rejectionOf(service.register(MISSING_ID, USER_ID, MANAGER)),
        MISSING_ID,
      );
    });

    // Scenario: Les refus d'inscription existants sont inchangés
    it('published activity without registration: 400 "does not require registration", no code', async () => {
      putActivity({ requiresRegistration: false });

      const error = await rejectionOf(
        service.register(ACTIVITY_ID, USER_ID, MEMBER),
      );

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as Error).message).toBe(
        `Activity ${ACTIVITY_ID} does not require registration`,
      );
      expect(bodyOf(error)).not.toHaveProperty('code');
    });

    it('published activity, manager: registration still works (no draft refusal)', async () => {
      const registration = await service.register(
        ACTIVITY_ID,
        USER_ID,
        MANAGER,
      );

      expect(registrations.rowFor(ACTIVITY_ID, USER_ID)?.id).toBe(
        registration.id,
      );
    });
  });

  // ------------------------------------------------------- unregister (US-004)
  describe('unregister on a draft (US-004 C2 · R11)', () => {
    // Scenario: Un membre ne peut pas se désinscrire d'un brouillon
    it('member: 404 on a past draft, deadline not mentioned, nothing deleted', async () => {
      putDraft({ datetime: new Date(NOW - DAY) });
      registrations.seed({
        activity: { id: DRAFT_ID },
        user: { id: USER_ID },
      });

      const error = await rejectionOf(
        service.unregister(DRAFT_ID, USER_ID, MEMBER),
      );

      expectNotFound(error, DRAFT_ID);
      expect(JSON.stringify(bodyOf(error)).toLowerCase()).not.toContain(
        'deadline',
      );
      expect(registrations.rowFor(DRAFT_ID, USER_ID)).toBeDefined();
    });

    it('member: the 404 for a draft equals the 404 for a missing activity', async () => {
      putDraft();
      const draftError = await rejectionOf(
        service.unregister(DRAFT_ID, USER_ID, MEMBER),
      );
      activities.delete(DRAFT_ID);
      const missingError = await rejectionOf(
        service.unregister(DRAFT_ID, USER_ID, MEMBER),
      );

      expect(bodyOf(draftError)).toEqual(bodyOf(missingError));
    });

    it('manager: unregister from a future draft is unchanged (rows removed)', async () => {
      putDraft();
      registrations.seed({
        activity: { id: DRAFT_ID },
        user: { id: USER_ID },
      });

      await service.unregister(DRAFT_ID, USER_ID, MANAGER);

      expect(registrations.rowFor(DRAFT_ID, USER_ID)).toBeUndefined();
    });

    it('manager: a past draft keeps the existing 400 "unregistration deadline" refusal', async () => {
      putDraft({ datetime: new Date(NOW - DAY) });

      const error = await rejectionOf(
        service.unregister(DRAFT_ID, USER_ID, MANAGER),
      );

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as Error).message).toBe(UNREGISTER_DEADLINE_MESSAGE);
    });

    it('published past activity: 400 "unregistration deadline" unchanged for a member', async () => {
      putActivity({ datetime: new Date(NOW - DAY) });

      const error = await rejectionOf(
        service.unregister(ACTIVITY_ID, USER_ID, MEMBER),
      );

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as Error).message).toBe(UNREGISTER_DEADLINE_MESSAGE);
    });
  });

  // -------------------------------------------------- getParticipants (US-004)
  describe('getParticipants (US-004 C2 · R11)', () => {
    const seedParticipant = (activityId: string, userId: string) =>
      attendance.seed({
        activity: { id: activityId },
        user: participant(userId),
        isPresent: true,
      });

    // Scenario: Un membre ne peut pas consulter les participants d'un brouillon
    it('member: 404 on a draft, identical to the 404 of a missing activity, no names leaked', async () => {
      putDraft();
      seedParticipant(DRAFT_ID, 'user-2');

      const draftError = await rejectionOf(
        service.getParticipants(DRAFT_ID, MEMBER),
      );
      expectNotFound(draftError, DRAFT_ID);
      expect(JSON.stringify(bodyOf(draftError))).not.toContain('user-2');

      activities.delete(DRAFT_ID);
      const missingError = await rejectionOf(
        service.getParticipants(DRAFT_ID, MEMBER),
      );
      expect(bodyOf(draftError)).toEqual(bodyOf(missingError));
    });

    it('a missing activity now answers 404 for everyone (was 200 [])', async () => {
      expectNotFound(
        await rejectionOf(service.getParticipants(MISSING_ID, MEMBER)),
        MISSING_ID,
      );
      expectNotFound(
        await rejectionOf(service.getParticipants(MISSING_ID, MANAGER)),
        MISSING_ID,
      );
    });

    // Scenario: Un gestionnaire consulte les participants d'un brouillon
    it('manager: the participants of a draft are returned', async () => {
      putDraft();
      seedParticipant(DRAFT_ID, 'user-2');

      const list = await service.getParticipants(DRAFT_ID, MANAGER);

      expect(list).toEqual([
        expect.objectContaining({
          userId: 'user-2',
          firstName: 'First-user-2',
          lastName: 'Last-user-2',
          isPresent: true,
        }),
      ]);
    });

    it('member: the participants of a published activity are still returned', async () => {
      seedParticipant(ACTIVITY_ID, 'user-3');

      const list = await service.getParticipants(ACTIVITY_ID, MEMBER);

      expect(list.map((p) => p.userId)).toEqual(['user-3']);
    });
  });

  // ------------------------------------- attendance validations (US-004 · R8)
  describe('attendance validation on a draft (US-004 C2 · R8, D9)', () => {
    const OTHER_USER = 'user-2';

    // Scenario: Aucune présence ne peut être validée sur un brouillon
    it('validate presence on a draft: 400 ACTIVITY_NOT_PUBLISHED, nothing stored', async () => {
      putDraft();

      const error = await rejectionOf(
        service.validatePresence(DRAFT_ID, USER_ID, true),
      );

      expectNotPublished(error);
      expect(attendance.save).not.toHaveBeenCalled();
      expect(attendance.updates).toEqual([]);
      expect(attendance.rowFor(DRAFT_ID, USER_ID)).toBeUndefined();
    });

    // Scenario: Aucune absence ne peut être validée sur un brouillon
    it('validate absence on a draft: 400 ACTIVITY_NOT_PUBLISHED, nothing stored', async () => {
      putDraft();

      const error = await rejectionOf(
        service.validatePresence(DRAFT_ID, USER_ID, false),
      );

      expectNotPublished(error);
      expect(attendance.save).not.toHaveBeenCalled();
      expect(attendance.rowFor(DRAFT_ID, USER_ID)).toBeUndefined();
    });

    it('an existing attendance on a draft is not modified either', async () => {
      putDraft();
      attendance.seed({
        id: 'att-draft',
        activity: { id: DRAFT_ID },
        user: { id: USER_ID },
        isPresent: true,
      });

      expectNotPublished(
        await rejectionOf(service.validatePresence(DRAFT_ID, USER_ID, false)),
      );
      expect(attendance.save).not.toHaveBeenCalled();
      expect(attendance.rowFor(DRAFT_ID, USER_ID)?.isPresent).toBe(true);
    });

    // Scenario: Aucun participant ne peut être ajouté en lot à un brouillon
    it('bulk add of two members on a draft: 400 ACTIVITY_NOT_PUBLISHED, nothing stored', async () => {
      putDraft();

      const error = await rejectionOf(
        service.bulkAddParticipants(DRAFT_ID, [USER_ID, OTHER_USER]),
      );

      expectNotPublished(error);
      expect(attendance.save).not.toHaveBeenCalled();
      expect(attendance.rowFor(DRAFT_ID, USER_ID)).toBeUndefined();
      expect(attendance.rowFor(DRAFT_ID, OTHER_USER)).toBeUndefined();
    });

    // Scenario: Le refus « activité non publiée » passe avant les autres refus de validation
    it.each([
      [
        'validate',
        (s: ActivitiesService) => s.validatePresence(DRAFT_ID, USER_ID, true),
      ],
      [
        'invalidate',
        (s: ActivitiesService) => s.validatePresence(DRAFT_ID, USER_ID, false),
      ],
      [
        'bulk-add',
        (s: ActivitiesService) => s.bulkAddParticipants(DRAFT_ID, [USER_ID]),
      ],
    ])(
      '%s on a draft not requiring validation: ACTIVITY_NOT_PUBLISHED wins, no mention of attendance validation',
      async (_name, call) => {
        putDraft({ requiresAttendanceValidation: false });

        const error = await rejectionOf(call(service));

        expectNotPublished(error);
        expect(JSON.stringify(bodyOf(error)).toLowerCase()).not.toContain(
          'attendance validation',
        );
        expect(attendance.save).not.toHaveBeenCalled();
      },
    );

    it('a past draft is refused with ACTIVITY_NOT_PUBLISHED too (R15)', async () => {
      putDraft({ datetime: new Date(NOW - DAY) });

      expectNotPublished(
        await rejectionOf(service.validatePresence(DRAFT_ID, USER_ID, true)),
      );
    });

    it('a missing activity still answers 404 before the "not published" check', async () => {
      expectNotFound(
        await rejectionOf(service.validatePresence(MISSING_ID, USER_ID, true)),
        MISSING_ID,
      );
      expectNotFound(
        await rejectionOf(service.bulkAddParticipants(MISSING_ID, [USER_ID])),
        MISSING_ID,
      );
    });

    // Scenario: La validation des présences reste possible sur une activité publiée
    it('published activity requiring validation: presence is recorded', async () => {
      await service.validatePresence(ACTIVITY_ID, USER_ID, true);

      expect(attendance.rowFor(ACTIVITY_ID, USER_ID)?.isPresent).toBe(true);
    });

    it('published activity not requiring validation: existing 400, without code', async () => {
      putActivity({ requiresAttendanceValidation: false });

      const error = await rejectionOf(
        service.validatePresence(ACTIVITY_ID, USER_ID, true),
      );

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as Error).message).toBe(
        `Activity ${ACTIVITY_ID} does not require attendance validation`,
      );
      expect(bodyOf(error)).not.toHaveProperty('code');
    });

    it('deleteParticipant stays possible on a draft (D9 only covers three actions)', async () => {
      putDraft();
      registrations.seed({ activity: { id: DRAFT_ID }, user: { id: USER_ID } });
      attendance.seed({
        activity: { id: DRAFT_ID },
        user: { id: USER_ID },
        isPresent: true,
      });

      await service.deleteParticipant(DRAFT_ID, USER_ID);

      expect(registrations.rowFor(DRAFT_ID, USER_ID)).toBeUndefined();
      expect(attendance.rowFor(DRAFT_ID, USER_ID)).toBeUndefined();
    });
  });

  // ---------------------------------------------------- updateStatus (R10)
  describe('updateStatus (US-004 C2 · R10)', () => {
    // Scenario: Une activité avec des inscriptions ne peut pas repasser en brouillon
    it('published with a registration → draft: 400 ACTIVITY_HAS_PARTICIPATIONS, stays published, registration kept', async () => {
      registrations.seed({
        activity: { id: ACTIVITY_ID },
        user: { id: USER_ID },
      });

      const error = await rejectionOf(
        service.updateStatus(ACTIVITY_ID, ActivityStatus.DRAFT),
      );

      expectHasParticipations(error);
      expect(bodyOf(error).message).toBe(
        'An activity with registrations or attendance records cannot be set back to draft.',
      );
      expect(activitiesRepository.save).not.toHaveBeenCalled();
      expect(activities.get(ACTIVITY_ID)?.status).toBe(
        ActivityStatus.PUBLISHED,
      );
      // ...and the member still sees the activity and their registration.
      const detail = await service.findByIdWithRegistration(
        ACTIVITY_ID,
        USER_ID,
        MEMBER,
      );
      expect(detail.isRegistered).toBe(true);
    });

    it('the registration count alone decides: attendance is not queried when a registration exists', async () => {
      registrations.seed({
        activity: { id: ACTIVITY_ID },
        user: { id: 'someone-else' },
      });

      await rejectionOf(
        service.updateStatus(ACTIVITY_ID, ActivityStatus.DRAFT),
      );

      expect(attendance.createQueryBuilder).not.toHaveBeenCalled();
    });

    // Scenario: Une activité avec des présences enregistrées ne peut pas repasser en brouillon
    it.each([true, false])(
      'published with only an attendance (isPresent = %p) → draft: 400 ACTIVITY_HAS_PARTICIPATIONS, attendance kept',
      async (isPresent) => {
        attendance.seed({
          id: 'att-1',
          activity: { id: ACTIVITY_ID },
          user: { id: USER_ID },
          isPresent,
        });

        const error = await rejectionOf(
          service.updateStatus(ACTIVITY_ID, ActivityStatus.DRAFT),
        );

        expectHasParticipations(error);
        expect(activitiesRepository.save).not.toHaveBeenCalled();
        expect(activities.get(ACTIVITY_ID)?.status).toBe(
          ActivityStatus.PUBLISHED,
        );
        expect(attendance.rowFor(ACTIVITY_ID, USER_ID)).toMatchObject({
          id: 'att-1',
          isPresent,
        });
      },
    );

    it('participations of another activity do not block', async () => {
      registrations.seed({ activity: { id: 'other' }, user: { id: USER_ID } });
      attendance.seed({
        activity: { id: 'other' },
        user: { id: USER_ID },
        isPresent: true,
      });

      const updated = await service.updateStatus(
        ACTIVITY_ID,
        ActivityStatus.DRAFT,
      );

      expect(updated.status).toBe(ActivityStatus.DRAFT);
    });

    // Scenario: Une activité redevenue brouillon disparaît pour les membres
    it('published without participations → draft succeeds, then disappears for a member (list + 404)', async () => {
      const visibleBefore = await service.findAll(USER_ID, MEMBER);
      expect(visibleBefore.map((a) => a.id)).toContain(ACTIVITY_ID);

      const updated = await service.updateStatus(
        ACTIVITY_ID,
        ActivityStatus.DRAFT,
      );

      expect(updated.status).toBe(ActivityStatus.DRAFT);
      expect(activities.get(ACTIVITY_ID)?.status).toBe(ActivityStatus.DRAFT);

      const visibleAfter = await service.findAll(USER_ID, MEMBER);
      expect(visibleAfter.map((a) => a.id)).not.toContain(ACTIVITY_ID);
      expectNotFound(
        await rejectionOf(
          service.findByIdWithRegistration(ACTIVITY_ID, USER_ID, MEMBER),
        ),
        ACTIVITY_ID,
      );
    });

    it.each([
      [ActivityStatus.DRAFT, ActivityStatus.PUBLISHED],
      [ActivityStatus.DRAFT, ActivityStatus.DRAFT],
      [ActivityStatus.PUBLISHED, ActivityStatus.PUBLISHED],
    ])(
      '%s → %s is not blocked by existing participations (R10 only targets published → draft)',
      async (from, to) => {
        putActivity({ status: from });
        registrations.seed({
          activity: { id: ACTIVITY_ID },
          user: { id: USER_ID },
        });

        const updated = await service.updateStatus(ACTIVITY_ID, to);

        expect(updated.status).toBe(to);
        expect(activities.get(ACTIVITY_ID)?.status).toBe(to);
      },
    );

    it('a past published activity keeps the existing 400 "A past activity cannot be modified." (checked before R10)', async () => {
      putActivity({ datetime: new Date(NOW - DAY) });
      registrations.seed({
        activity: { id: ACTIVITY_ID },
        user: { id: USER_ID },
      });

      const error = await rejectionOf(
        service.updateStatus(ACTIVITY_ID, ActivityStatus.DRAFT),
      );

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as Error).message).toBe(PAST_MODIFY_MESSAGE);
      expect(bodyOf(error)).not.toHaveProperty('code');
      expect(activitiesRepository.save).not.toHaveBeenCalled();
    });

    it('a past draft cannot be published (existing refusal, R15)', async () => {
      putDraft({ datetime: new Date(NOW - DAY) });

      const error = await rejectionOf(
        service.updateStatus(DRAFT_ID, ActivityStatus.PUBLISHED),
      );

      expect((error as Error).message).toBe(PAST_MODIFY_MESSAGE);
    });

    it('an invalid status is refused first (400), a missing activity answers 404', async () => {
      const invalid = await rejectionOf(
        service.updateStatus(MISSING_ID, 'archived' as ActivityStatus),
      );
      expect(invalid).toBeInstanceOf(BadRequestException);
      expect((invalid as Error).message).toContain('Invalid activity status');

      expectNotFound(
        await rejectionOf(
          service.updateStatus(MISSING_ID, ActivityStatus.DRAFT),
        ),
        MISSING_ID,
      );
    });
  });

  // ------------------------------------- updateActivity never changes status
  // Review 🔴 (R10 bypass) + D24 = A: `status` is removed from
  // UpdateActivityRequest. Defence in depth: even if the object passed to the
  // service still carries a `status` (stale client, missing pipe), the update
  // route must never change it — only `updateStatus` (R10, activity:publish)
  // may.
  describe('updateActivity ignores status (US-004 R10 · D24)', () => {
    const editBody = (extra: Record<string, unknown> = {}) =>
      ({
        title: 'Nouveau titre',
        description: 'Nouvelle description',
        location: 'Charleroi',
        datetime: new Date(NOW + 2 * DAY),
        points: 20,
        requiresRegistration: true,
        requiresAttendanceValidation: true,
        ...extra,
      }) as unknown as Parameters<ActivitiesService['updateActivity']>[1];

    const savedStatuses = (): unknown[] =>
      activitiesRepository.save.mock.calls.map(
        ([entity]: [Partial<Activity>]) => entity.status,
      );

    // Scenario: Une activité avec des inscriptions ne peut pas repasser en brouillon (via PATCH /:id)
    it('published with a registration + status "draft" in the body: stays published, other fields updated, registration kept', async () => {
      registrations.seed({
        activity: { id: ACTIVITY_ID },
        user: { id: USER_ID },
      });

      const updated = await service.updateActivity(
        ACTIVITY_ID,
        editBody({ status: ActivityStatus.DRAFT }),
      );

      expect(updated.status).toBe(ActivityStatus.PUBLISHED);
      expect(updated.title).toBe('Nouveau titre');
      expect(activities.get(ACTIVITY_ID)?.status).toBe(
        ActivityStatus.PUBLISHED,
      );
      expect(activities.get(ACTIVITY_ID)?.title).toBe('Nouveau titre');
      expect(savedStatuses()).not.toContain(ActivityStatus.DRAFT);
      expect(registrations.rowFor(ACTIVITY_ID, USER_ID)).toBeDefined();
      // ...and the member still sees it and their registration.
      const detail = await service.findByIdWithRegistration(
        ACTIVITY_ID,
        USER_ID,
        MEMBER,
      );
      expect(detail.isRegistered).toBe(true);
    });

    it('published without participations + status "draft": still published, still visible to a member', async () => {
      const updated = await service.updateActivity(
        ACTIVITY_ID,
        editBody({ status: ActivityStatus.DRAFT }),
      );

      expect(updated.status).toBe(ActivityStatus.PUBLISHED);
      expect(activities.get(ACTIVITY_ID)?.status).toBe(
        ActivityStatus.PUBLISHED,
      );
      const visible = await service.findAll(USER_ID, MEMBER);
      expect(visible.map((a) => a.id)).toContain(ACTIVITY_ID);
    });

    // Review 🟡: activity:edit without activity:publish must not publish.
    it('draft + status "published" in the body: stays a draft, still hidden from a member (404)', async () => {
      putDraft();

      const updated = await service.updateActivity(
        DRAFT_ID,
        editBody({ status: ActivityStatus.PUBLISHED }),
      );

      expect(updated.status).toBe(ActivityStatus.DRAFT);
      expect(updated.title).toBe('Nouveau titre');
      expect(activities.get(DRAFT_ID)?.status).toBe(ActivityStatus.DRAFT);
      expect(savedStatuses()).not.toContain(ActivityStatus.PUBLISHED);
      expectNotFound(
        await rejectionOf(
          service.findByIdWithRegistration(DRAFT_ID, USER_ID, MEMBER),
        ),
        DRAFT_ID,
      );
    });

    it('an invalid status value in the body is ignored as well (no "archived" stored)', async () => {
      const updated = await service.updateActivity(
        ACTIVITY_ID,
        editBody({ status: 'archived' }),
      );

      expect(updated.status).toBe(ActivityStatus.PUBLISHED);
      expect(activities.get(ACTIVITY_ID)?.status).toBe(
        ActivityStatus.PUBLISHED,
      );
    });

    it('non-regression: an update without status changes the fields and keeps the status', async () => {
      putDraft();

      const updated = await service.updateActivity(DRAFT_ID, editBody());

      expect(updated).toMatchObject({
        id: DRAFT_ID,
        title: 'Nouveau titre',
        location: 'Charleroi',
        points: 20,
        status: ActivityStatus.DRAFT,
      });
      expect(activitiesRepository.save).toHaveBeenCalledTimes(1);
    });
  });

  // ------------------------------- updateActivity targets only the URL :id
  // Review 🔴 + D26 = A: the body `id` (UpdateActivityRequest.id, kept in the
  // model) must never redirect the save. Otherwise PATCH /:draftId with
  // { id: publishedId } un-publishes an activity with registrations (R10),
  // PATCH /:publishedId with { id: draftId } publishes a draft without
  // activity:publish, and a past activity can be overwritten through a future
  // one. updateActivity forces `id: activity.id` (URL activity).
  describe('updateActivity ignores the body id (US-004 R10 · D26)', () => {
    const OTHER_ID = 'activity-other';
    const PAST_ID = 'activity-past';

    const editBody = (bodyId: string) =>
      ({
        id: bodyId,
        title: 'Nouveau titre',
        location: 'Charleroi',
        points: 20,
      }) as unknown as Parameters<ActivitiesService['updateActivity']>[1];

    const savedIds = (): unknown[] =>
      activitiesRepository.save.mock.calls.map(
        ([entity]: [Partial<Activity>]) => entity.id,
      );

    const expectSavedOnlyOnce = (urlId: string): void => {
      expect(activitiesRepository.save).toHaveBeenCalledTimes(1);
      expect(savedIds()).toEqual([urlId]);
    };

    // R10 bypass: un-publishing a published activity with registrations.
    it('PATCH /:draftId with body id = published activity with a registration: only the draft is saved, the published one stays published and untouched', async () => {
      putDraft();
      const publishedBefore = { ...activities.get(ACTIVITY_ID) };
      registrations.seed({
        activity: { id: ACTIVITY_ID },
        user: { id: USER_ID },
      });

      const updated = await service.updateActivity(
        DRAFT_ID,
        editBody(ACTIVITY_ID),
      );

      expectSavedOnlyOnce(DRAFT_ID);
      expect(updated).toMatchObject({
        id: DRAFT_ID,
        title: 'Nouveau titre',
        status: ActivityStatus.DRAFT,
      });
      expect(activities.get(DRAFT_ID)).toMatchObject({
        id: DRAFT_ID,
        title: 'Nouveau titre',
        status: ActivityStatus.DRAFT,
      });
      expect(activities.get(ACTIVITY_ID)).toEqual(publishedBefore);
      expect(activities.size).toBe(2);
      // ...the member still sees the published activity and their registration.
      const detail = await service.findByIdWithRegistration(
        ACTIVITY_ID,
        USER_ID,
        MEMBER,
      );
      expect(detail.status).toBe(ActivityStatus.PUBLISHED);
      expect(detail.isRegistered).toBe(true);
    });

    // activity:publish bypass: publishing a draft through the edit route.
    it('PATCH /:publishedId with body id = draft: the draft stays a draft, untouched and hidden from a member (404)', async () => {
      putDraft();
      const draftBefore = { ...activities.get(DRAFT_ID) };

      const updated = await service.updateActivity(
        ACTIVITY_ID,
        editBody(DRAFT_ID),
      );

      expectSavedOnlyOnce(ACTIVITY_ID);
      expect(updated).toMatchObject({
        id: ACTIVITY_ID,
        title: 'Nouveau titre',
        status: ActivityStatus.PUBLISHED,
      });
      expect(activities.get(DRAFT_ID)).toEqual(draftBefore);
      expectNotFound(
        await rejectionOf(
          service.findByIdWithRegistration(DRAFT_ID, USER_ID, MEMBER),
        ),
        DRAFT_ID,
      );
    });

    // Past check bypass: overwriting a past activity through a future one.
    it('PATCH /:futureId with body id = past activity: the past activity is untouched, only the URL activity is saved', async () => {
      putActivity({
        id: PAST_ID,
        title: 'Passée',
        datetime: new Date(NOW - DAY),
      });
      const pastBefore = { ...activities.get(PAST_ID) };

      const updated = await service.updateActivity(
        ACTIVITY_ID,
        editBody(PAST_ID),
      );

      expectSavedOnlyOnce(ACTIVITY_ID);
      expect(updated.id).toBe(ACTIVITY_ID);
      expect(activities.get(PAST_ID)).toEqual(pastBefore);
    });

    it('PATCH /:pastId with body id = future activity: 400 "A past activity cannot be modified.", nothing saved (check on the URL activity)', async () => {
      putActivity({ id: PAST_ID, datetime: new Date(NOW - DAY) });
      const futureBefore = { ...activities.get(ACTIVITY_ID) };

      const error = await rejectionOf(
        service.updateActivity(PAST_ID, editBody(ACTIVITY_ID)),
      );

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as Error).message).toBe(PAST_MODIFY_MESSAGE);
      expect(activitiesRepository.save).not.toHaveBeenCalled();
      expect(activities.get(ACTIVITY_ID)).toEqual(futureBefore);
    });

    it('body id of a non-existent activity: no new row, the URL activity is updated', async () => {
      const updated = await service.updateActivity(
        ACTIVITY_ID,
        editBody(OTHER_ID),
      );

      expectSavedOnlyOnce(ACTIVITY_ID);
      expect(updated.id).toBe(ACTIVITY_ID);
      expect(activities.has(OTHER_ID)).toBe(false);
      expect(activities.size).toBe(1);
      expect(activities.get(ACTIVITY_ID)?.title).toBe('Nouveau titre');
    });

    it('URL id not found: 404 even if the body id exists, nothing saved', async () => {
      expectNotFound(
        await rejectionOf(
          service.updateActivity(MISSING_ID, editBody(ACTIVITY_ID)),
        ),
        MISSING_ID,
      );
      expect(activitiesRepository.save).not.toHaveBeenCalled();
    });

    it('non-regression: body id equal to the URL id updates that activity', async () => {
      const updated = await service.updateActivity(
        ACTIVITY_ID,
        editBody(ACTIVITY_ID),
      );

      expectSavedOnlyOnce(ACTIVITY_ID);
      expect(updated).toMatchObject({
        id: ACTIVITY_ID,
        title: 'Nouveau titre',
        status: ActivityStatus.PUBLISHED,
      });
    });
  });
});
