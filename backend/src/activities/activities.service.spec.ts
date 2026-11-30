import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import { ActivitiesService } from './activities.service';
import { Activity } from './entities/activity.entity';
import { AttendanceValidation } from './entities/attendance-validation.entity';
import { Registration } from './entities/registration.entity';

// US-002 · C4 — ActivitiesService tolerates a concurrent duplicate write (D2:
// responses unchanged). D6 = A: no database. The fake repositories below play
// the role of the C1 unique index (activityId, userId); races are forced
// deterministically with a 2-slot barrier on the first two getOne() calls.
describe('ActivitiesService (US-002 C4)', () => {
  const NOW = Date.UTC(2026, 10, 30, 10, 0, 0);
  const DAY = 24 * 60 * 60 * 1000;
  const ACTIVITY_ID = 'activity-1';
  const USER_ID = 'user-1';
  const DEADLINE_MESSAGE = 'The registration deadline has passed.';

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
    user?: { id: string };
    isPresent?: boolean;
    registeredAt?: Date;
    validatedAt?: Date;
  };
  type Params = { activityId?: string; userId?: string };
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

  // ------------------------------------------------------------------ setup
  let service: ActivitiesService;
  let activitiesRepository: { findOne: jest.Mock };
  let registrations: FakeUniqueRepository;
  let attendance: FakeUniqueRepository;
  let activity: Partial<Activity>;

  const futureActivity = (overrides: Partial<Activity> = {}) => ({
    id: ACTIVITY_ID,
    title: 'Activity',
    datetime: new Date(NOW + DAY),
    points: 10,
    requiresRegistration: true,
    requiresAttendanceValidation: true,
    ...overrides,
  });

  beforeEach(async () => {
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    activity = futureActivity();
    activitiesRepository = {
      findOne: jest.fn(() => Promise.resolve({ ...activity })),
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

  // --------------------------------------------------------------- register
  describe('register', () => {
    // Scenario: Deux demandes d'inscription simultanées ne créent qu'une inscription
    it('two simultaneous registrations create one row and both return the same registration', async () => {
      registrations.barrier = createBarrier(2);

      const [first, second] = await Promise.all([
        service.register(ACTIVITY_ID, USER_ID),
        service.register(ACTIVITY_ID, USER_ID),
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

      const result = await service.register(ACTIVITY_ID, USER_ID);

      expect(result.id).toBe('reg-original');
      expect(result.registeredAt).toEqual(original.registeredAt);
      expect(registrations.save).not.toHaveBeenCalled();
      expect(registrations.rows.size).toBe(1);
    });

    // Scenario: Les refus d'inscription existants sont inchangés
    it('refuses a past activity with 400 "The registration deadline has passed." and creates nothing', async () => {
      activity = futureActivity({ datetime: new Date(NOW - DAY) });

      const call = service.register(ACTIVITY_ID, USER_ID);

      await expect(call).rejects.toBeInstanceOf(BadRequestException);
      await expect(call).rejects.toThrow(DEADLINE_MESSAGE);
      expect(registrations.save).not.toHaveBeenCalled();
      expect(registrations.rows.size).toBe(0);
    });

    it('still refuses (400) an activity that does not require registration', async () => {
      activity = futureActivity({ requiresRegistration: false });

      await expect(service.register(ACTIVITY_ID, USER_ID)).rejects.toThrow(
        BadRequestException,
      );
      expect(registrations.save).not.toHaveBeenCalled();
    });

    it('rethrows a non-duplicate database error as is (FK violation)', async () => {
      const error = foreignKeyError();
      registrations.save.mockRejectedValueOnce(error);

      await expect(service.register(ACTIVITY_ID, USER_ID)).rejects.toBe(error);
    });

    it('rethrows a plain Error from save as is', async () => {
      const error = new Error('boom');
      registrations.save.mockRejectedValueOnce(error);

      await expect(service.register(ACTIVITY_ID, USER_ID)).rejects.toBe(error);
    });

    // R3 — duplicate, then the winner disappeared (concurrent unregister)
    it('rethrows the original duplicate error when the re-read finds nothing', async () => {
      const error = duplicateError();
      registrations.save.mockRejectedValueOnce(error);

      await expect(service.register(ACTIVITY_ID, USER_ID)).rejects.toBe(error);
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

      await service.unregister(ACTIVITY_ID, USER_ID);

      expect(registrations.rowFor(ACTIVITY_ID, USER_ID)).toBeUndefined();
      expect(attendance.rowFor(ACTIVITY_ID, USER_ID)).toBeUndefined();

      const again = await service.register(ACTIVITY_ID, USER_ID);

      expect(again.id).toBeDefined();
      expect(again.id).not.toBe('reg-old');
      expect(registrations.rows.size).toBe(1);
      expect(registrations.rowFor(ACTIVITY_ID, USER_ID)?.id).toBe(again.id);
    });
  });

  // -------------------------------------------------------- validatePresence
  describe('validatePresence', () => {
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
      activity = futureActivity({ requiresAttendanceValidation: false });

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
  describe('bulkAddParticipants', () => {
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
});
