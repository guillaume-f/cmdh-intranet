import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { providePrimeNG } from 'primeng/config';
import { Observable, of, throwError } from 'rxjs';
import fr from '../../../../assets/i18n/fr.json';
import { AuthService } from '../../../core/auth/auth.service';
import { Permission } from '../../../core/auth/permissions.type';
import { UserDto } from '../../../core/auth/user.model';
import { ActivitiesRepository } from '../../../repositories/activities/activities.repository';
import { ActivityAttendanceDto } from '../../../repositories/activities/activity-participant.model';
import { ActivityDto } from '../../../repositories/activities/activity.model';
import { UsersRepository } from '../../../repositories/users/users.repository';
import { ActivityDetailComponent } from './activity-detail.component';

// US-004 · C6 — Écran de détail : état « Activité introuvable ou indisponible » (R5, D2, D4, D18, D19)
// et actions de validation de participation masquées sur un brouillon (R14, D14).
// Textes comparés sans tenir compte de la casse (D20).
describe('ActivityDetailComponent (US-004 C6)', () => {
  const NOW = new Date('2026-06-15T10:00:00Z');
  const FUTURE = new Date('2026-07-01T18:00:00Z');
  const PAST = new Date('2026-06-01T18:00:00Z');

  const NOT_FOUND_TEXT = 'activité introuvable ou indisponible';
  const BACK_TO_LIST_TEXT = 'retour aux activités';
  const LOADING_TEXT = "chargement de l'activité...";

  const MANAGER_PERMISSIONS: Permission[] = [
    'activity:read',
    'activity:edit',
    'activity:publish',
    'registration:read',
    'registration:delete',
    'attendance:validate',
  ];
  const MEMBER_PERMISSIONS: Permission[] = [
    'activity:read',
    'registration:create',
    'registration:read',
    'registration:delete',
  ];

  const norm = (text: string | null | undefined): string =>
    (text ?? '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('fr');

  const buildActivity = (overrides: Partial<ActivityDto> = {}): ActivityDto => ({
    id: 'act-1',
    title: 'Messe de Pâques à la gériatrie',
    description: 'Description publique',
    datetime: FUTURE,
    points: 3,
    location: 'Rue de la Gériatrie 1',
    requiresRegistration: true,
    requiresAttendanceValidation: true,
    status: 'published',
    createdById: 'creator-1',
    createdAt: new Date('2026-05-01T08:00:00Z'),
    isRegistered: false,
    registeredAt: null,
    ...overrides,
  });

  const buildUser = (overrides: Partial<UserDto> = {}): UserDto => ({
    id: 'user-x',
    email: 'x@example.test',
    firstName: 'Paul',
    lastName: 'Martin',
    role: 'member',
    extraPermissions: [],
    deniedPermissions: [],
    permissions: [],
    active: true,
    niss: '12345678901',
    entryYear: 2020,
    ...overrides,
  });

  const notFoundError = (id: string) =>
    new HttpErrorResponse({
      status: 404,
      statusText: 'Not Found',
      url: `/api/activities/${id}`,
      error: { statusCode: 404, error: 'Not Found', message: `Activity ${id} not found` },
    });

  const serverError = () =>
    new HttpErrorResponse({
      status: 500,
      statusText: 'Internal Server Error',
      error: { statusCode: 500, message: 'Internal server error' },
    });

  let activitiesRepository: {
    getActivityById: ReturnType<typeof vi.fn>;
    getActivityParticipants: ReturnType<typeof vi.fn>;
    register: ReturnType<typeof vi.fn>;
    unregister: ReturnType<typeof vi.fn>;
    deleteActivity: ReturnType<typeof vi.fn>;
    validateParticipantPresence: ReturnType<typeof vi.fn>;
    addParticipantsWithPresence: ReturnType<typeof vi.fn>;
    deleteParticipantRegistration: ReturnType<typeof vi.fn>;
  };
  let usersRepository: { getAllUsers: ReturnType<typeof vi.fn> };

  interface SetupOptions {
    activityId?: string;
    permissions: Permission[];
    getActivity: (id: string) => Observable<ActivityDto>;
    participants?: ActivityAttendanceDto[];
    users?: UserDto[];
    register?: () => Observable<void>;
  }

  async function render(fixture: ComponentFixture<ActivityDetailComponent>) {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function setup(options: SetupOptions) {
    activitiesRepository = {
      getActivityById: vi.fn(options.getActivity),
      getActivityParticipants: vi.fn(() => of(options.participants ?? [])),
      register: vi.fn(options.register ?? (() => of(void 0))),
      unregister: vi.fn(() => of(void 0)),
      deleteActivity: vi.fn(() => of(void 0)),
      validateParticipantPresence: vi.fn(() => of(void 0)),
      addParticipantsWithPresence: vi.fn(() => of(void 0)),
      deleteParticipantRegistration: vi.fn(() => of(void 0)),
    };
    usersRepository = { getAllUsers: vi.fn(() => of(options.users ?? [])) };

    const permissions = options.permissions;
    const currentUser = signal<UserDto | null>(buildUser({ permissions }));
    const authServiceStub = {
      currentUser,
      userRole: () => currentUser()?.role ?? null,
      userPermissions: () => permissions,
      can: (p: Permission) => permissions.includes(p),
      canAll: (ps: Permission[]) => ps.every((p) => permissions.includes(p)),
      canAny: (ps: Permission[]) => ps.some((p) => permissions.includes(p)),
    };

    await TestBed.configureTestingModule({
      imports: [ActivityDetailComponent],
      providers: [
        provideRouter([]),
        providePrimeNG(),
        provideTranslateService({ lang: 'fr', fallbackLang: 'fr' }),
        { provide: AuthService, useValue: authServiceStub },
        { provide: ActivitiesRepository, useValue: activitiesRepository },
        { provide: UsersRepository, useValue: usersRepository },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({ activityId: options.activityId ?? 'act-1' })),
            snapshot: {
              paramMap: convertToParamMap({ activityId: options.activityId ?? 'act-1' }),
            },
          },
        },
      ],
    }).compileComponents();

    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('fr', fr);
    translate.use('fr');

    const router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const fixture = TestBed.createComponent(ActivityDetailComponent);
    await render(fixture);
    return fixture;
  }

  const root = (fixture: ComponentFixture<ActivityDetailComponent>): HTMLElement =>
    fixture.nativeElement as HTMLElement;

  const pageText = (fixture: ComponentFixture<ActivityDetailComponent>): string =>
    norm(root(fixture).textContent);

  const buttons = (fixture: ComponentFixture<ActivityDetailComponent>, label: string) =>
    Array.from(root(fixture).querySelectorAll('button')).filter(
      (b) => norm(b.textContent) === norm(label),
    );

  const backLink = (fixture: ComponentFixture<ActivityDetailComponent>) =>
    Array.from(root(fixture).querySelectorAll('a')).find(
      (a) => norm(a.textContent) === BACK_TO_LIST_TEXT,
    ) ?? null;

  const liveRegionsContaining = (
    fixture: ComponentFixture<ActivityDetailComponent>,
    text: string,
  ): HTMLElement[] =>
    Array.from(
      root(fixture).querySelectorAll<HTMLElement>('[role="alert"], [role="status"]'),
    ).filter((el) => norm(el.textContent).includes(text));

  const breadcrumbLabels = (fixture: ComponentFixture<ActivityDetailComponent>): unknown[] =>
    (fixture.componentInstance['breadcrumbItems']() as { label?: unknown }[]).map((i) => i.label);

  const expectNotFoundState = (fixture: ComponentFixture<ActivityDetailComponent>) => {
    const text = pageText(fixture);
    expect(text).toContain(NOT_FOUND_TEXT);
    expect(text).not.toContain(LOADING_TEXT);

    // Le message est annoncé par une seule zone role="alert".
    const regions = liveRegionsContaining(fixture, NOT_FOUND_TEXT);
    expect(regions).toHaveLength(1);
    expect(regions[0].getAttribute('role')).toBe('alert');

    // Lien « Retour aux activités » vers la liste, hors de la zone d'alerte.
    const link = backLink(fixture);
    expect(link).not.toBeNull();
    expect(link?.getAttribute('href')).toBe('/activities');
    expect(link?.closest('[role="alert"]')).toBeNull();

    // Fil d'Ariane réduit à « Activités ».
    expect(breadcrumbLabels(fixture)).toEqual(['Activités']);
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  describe('état Introuvable au chargement (R5, D2, D4)', () => {
    // Scenario: L'écran affiche un message clair sur le lien direct d'un brouillon
    it('shows « Activité introuvable ou indisponible » on a 404, without any draft data nor loading text', async () => {
      const fixture = await setup({
        activityId: 'draft-1',
        permissions: MEMBER_PERMISSIONS,
        getActivity: (id) => throwError(() => notFoundError(id)),
      });

      expectNotFoundState(fixture);
      expect(pageText(fixture)).not.toContain('brouillon');
      expect(pageText(fixture)).not.toContain('draft-1');
      expect(buttons(fixture, "S'inscrire")).toHaveLength(0);
      // La section des présences reste dans le bloc « chargé » : aucun appel /participants.
      expect(activitiesRepository.getActivityParticipants).not.toHaveBeenCalled();
      expect(root(fixture).querySelector('app-activity-attendance')).toBeNull();
    });

    // Scenario: L'écran affiche le même message pour une activité inexistante
    it('renders exactly the same screen for a hidden draft and for an unknown id', async () => {
      const draftFixture = await setup({
        activityId: 'draft-1',
        permissions: MEMBER_PERMISSIONS,
        getActivity: (id) => throwError(() => notFoundError(id)),
      });
      const draftText = pageText(draftFixture);
      TestBed.resetTestingModule();

      const missingFixture = await setup({
        activityId: 'missing-2',
        permissions: MEMBER_PERMISSIONS,
        getActivity: (id) => throwError(() => notFoundError(id)),
      });
      const missingText = pageText(missingFixture);

      expectNotFoundState(missingFixture);
      expect(missingText).toContain(NOT_FOUND_TEXT);
      expect(missingText).toBe(draftText);
      expect(missingText).not.toContain('missing-2');
    });

    it('does not move the focus automatically when the 404 comes from the initial load', async () => {
      const fixture = await setup({
        permissions: MEMBER_PERMISSIONS,
        getActivity: (id) => throwError(() => notFoundError(id)),
      });

      expect(document.activeElement).not.toBe(backLink(fixture));
    });

    // D18 — autres erreurs hors périmètre : comportement actuel (reste sur « Chargement… »).
    it('keeps the current behaviour on a non-404 error (no « introuvable » message)', async () => {
      const fixture = await setup({
        permissions: MEMBER_PERMISSIONS,
        getActivity: () => throwError(() => serverError()),
      });

      expect(pageText(fixture)).not.toContain(NOT_FOUND_TEXT);
      expect(pageText(fixture)).toContain(LOADING_TEXT);
    });
  });

  describe('activité chargée (non-régression)', () => {
    // Scenario: Un gestionnaire consulte le détail d'un brouillon (côté écran)
    it('shows the activity, the « Brouillon » badge and the full breadcrumb for a manager', async () => {
      const draft = buildActivity({ status: 'draft', title: 'Assemblée générale ordinaire' });
      const fixture = await setup({
        permissions: MANAGER_PERMISSIONS,
        getActivity: () => of(draft),
      });

      const text = pageText(fixture);
      expect(text).toContain(norm('Assemblée générale ordinaire'));
      expect(text).toContain('brouillon');
      expect(text).not.toContain(NOT_FOUND_TEXT);
      expect(backLink(fixture)).toBeNull();
      expect(breadcrumbLabels(fixture)).toEqual(['Activités', 'Assemblée générale ordinaire']);
    });
  });

  describe('inscription refusée en 404 page ouverte (D19)', () => {
    async function setupOpenPublishedActivity(register: () => Observable<void>) {
      return setup({
        permissions: MEMBER_PERMISSIONS,
        getActivity: () => of(buildActivity()),
        register,
      });
    }

    it('switches to the « introuvable » state, hides the activity and focuses « Retour aux activités »', async () => {
      const fixture = await setupOpenPublishedActivity(() =>
        throwError(() => notFoundError('act-1')),
      );
      expect(pageText(fixture)).toContain(norm('Messe de Pâques à la gériatrie'));

      const registerButton = buttons(fixture, "S'inscrire")[0];
      expect(registerButton).toBeDefined();
      registerButton.focus();
      registerButton.click();
      await render(fixture);

      expect(activitiesRepository.register).toHaveBeenCalledTimes(1);
      expectNotFoundState(fixture);
      const text = pageText(fixture);
      expect(text).not.toContain(norm('Messe de Pâques à la gériatrie'));
      expect(text).not.toContain(norm('Description publique'));
      expect(buttons(fixture, "S'inscrire")).toHaveLength(0);
      expect(document.activeElement).toBe(backLink(fixture));
      // Pas de rechargement après un 404 d'inscription (C6).
      expect(activitiesRepository.getActivityById).toHaveBeenCalledTimes(1);
    });

    it('keeps the current behaviour on another registration error (activity still displayed)', async () => {
      const badRequest = new HttpErrorResponse({
        status: 400,
        error: { statusCode: 400, message: 'The registration deadline has passed.' },
      });
      const fixture = await setupOpenPublishedActivity(() => throwError(() => badRequest));

      buttons(fixture, "S'inscrire")[0].click();
      await render(fixture);

      expect(pageText(fixture)).not.toContain(NOT_FOUND_TEXT);
      expect(pageText(fixture)).toContain(norm('Messe de Pâques à la gériatrie'));
    });

    // Scenario: Un membre s'inscrit toujours à une activité publiée (côté écran)
    it('still registers a member to a published activity and reloads it', async () => {
      const fixture = await setupOpenPublishedActivity(() => of(void 0));
      activitiesRepository.getActivityById.mockImplementation(() =>
        of(buildActivity({ isRegistered: true, registeredAt: NOW })),
      );

      buttons(fixture, "S'inscrire")[0].click();
      await render(fixture);

      expect(activitiesRepository.register).toHaveBeenCalledWith('act-1');
      expect(pageText(fixture)).toContain(norm('Se désinscrire'));
      expect(pageText(fixture)).not.toContain(NOT_FOUND_TEXT);
    });
  });

  describe('actions de validation de participation (R14, D14)', () => {
    const participant: ActivityAttendanceDto = {
      userId: 'member-1',
      firstName: 'Jean',
      lastName: 'Dupont',
      isPresent: null,
      presenceValidatedAt: null,
    };
    const addableUser = buildUser({ id: 'member-2', firstName: 'Marie', role: 'member' });

    // Scenario: L'écran masque les actions de validation de participation sur un brouillon
    it("hides « Valider présence », « Marquer absent » and « Ajouter et marquer présent(s) » on a past draft, keeps « Supprimer l'inscription »", async () => {
      const fixture = await setup({
        permissions: MANAGER_PERMISSIONS,
        getActivity: () =>
          of(
            buildActivity({ status: 'draft', datetime: PAST, requiresAttendanceValidation: true }),
          ),
        participants: [participant],
        users: [addableUser],
      });

      expect(pageText(fixture)).toContain(norm('Jean Dupont'));
      expect(pageText(fixture)).toContain(norm('Aucune validation de présence'));
      expect(buttons(fixture, 'Valider présence')).toHaveLength(0);
      expect(buttons(fixture, 'Marquer absent')).toHaveLength(0);
      expect(buttons(fixture, 'Ajouter et marquer présent(s)')).toHaveLength(0);
      expect(pageText(fixture)).not.toContain(norm('Ajouter des participants non inscrits'));
      expect(root(fixture).querySelector('p-multiselect')).toBeNull();
      expect(buttons(fixture, "Supprimer l'inscription")).toHaveLength(1);
      // canValidateAttendance=false → la liste des utilisateurs n'est pas chargée.
      expect(usersRepository.getAllUsers).not.toHaveBeenCalled();
    });

    // Scenario: L'écran affiche toujours les actions de validation de participation sur une activité publiée
    it('still shows the attendance actions on a past published activity', async () => {
      const fixture = await setup({
        permissions: MANAGER_PERMISSIONS,
        getActivity: () =>
          of(
            buildActivity({
              status: 'published',
              datetime: PAST,
              requiresAttendanceValidation: true,
            }),
          ),
        participants: [participant],
        users: [addableUser],
      });

      expect(buttons(fixture, 'Valider présence')).toHaveLength(1);
      expect(buttons(fixture, 'Marquer absent')).toHaveLength(1);
      expect(buttons(fixture, 'Ajouter et marquer présent(s)')).toHaveLength(1);
      expect(buttons(fixture, "Supprimer l'inscription")).toHaveLength(1);
    });
  });
});
