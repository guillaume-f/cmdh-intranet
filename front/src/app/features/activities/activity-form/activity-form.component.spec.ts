import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { providePrimeNG } from 'primeng/config';
import { Observable, of, Subject, throwError } from 'rxjs';
import fr from '../../../../assets/i18n/fr.json';
import { AuthService } from '../../../core/auth/auth.service';
import { Permission } from '../../../core/auth/permissions.type';
import { UserDto } from '../../../core/auth/user.model';
import { ActivitiesRepository } from '../../../repositories/activities/activities.repository';
import { ActivityDto } from '../../../repositories/activities/activity.model';
import { ActivityCreationNoticeService } from '../activity-creation-notice.service';
import { ActivityFormComponent } from './activity-form.component';

// US-004 · C5 — Redirection après création (R9, D8, D17)
// US-004 · C7 — Changement de statut : verrou anti double-clic + refus R10 affiché (R13, D13)
// Textes comparés sans tenir compte de la casse (D20). Codes d'erreur en dur : ils doivent
// rester identiques à ceux du back (ADR-0002, C3/C4).
describe('ActivityFormComponent (US-004 C5, C7)', () => {
  const NOW = new Date('2026-06-15T10:00:00Z');
  const FUTURE = new Date('2026-07-01T18:00:00Z');

  const UNPUBLISH_BLOCKED_TEXT =
    'impossible de repasser en brouillon : des inscriptions ou des présences existent';
  const MESSAGE_ID = 'unpublish-blocked-message';

  const MEMBER_CREATOR: Permission[] = [
    'activity:read',
    'activity:create',
    'registration:create',
    'registration:read',
    'registration:delete',
  ];
  const EDIT_ONLY_MANAGER: Permission[] = ['activity:read', 'activity:create', 'activity:edit'];
  const PUBLISH_ONLY_MANAGER: Permission[] = [
    'activity:read',
    'activity:create',
    'activity:publish',
  ];
  const FULL_MANAGER: Permission[] = [
    'activity:read',
    'activity:create',
    'activity:edit',
    'activity:publish',
  ];

  const norm = (text: string | null | undefined): string =>
    (text ?? '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('fr');

  const buildActivity = (overrides: Partial<ActivityDto> = {}): ActivityDto => ({
    id: 'act-1',
    title: 'Messe de Pâques à la gériatrie',
    description: 'Description',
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

  const badRequest = (body: Record<string, unknown>) =>
    new HttpErrorResponse({
      status: 400,
      statusText: 'Bad Request',
      error: { statusCode: 400, error: 'Bad Request', ...body },
    });

  const hasParticipationsError = () =>
    badRequest({
      message: 'An activity with registrations or attendance records cannot be set back to draft.',
      code: 'ACTIVITY_HAS_PARTICIPATIONS',
    });

  let activitiesRepository: {
    getActivityById: ReturnType<typeof vi.fn>;
    addActivity: ReturnType<typeof vi.fn>;
    updateActivity: ReturnType<typeof vi.fn>;
    setStatus: ReturnType<typeof vi.fn>;
  };
  let navigate: ReturnType<typeof vi.spyOn>;

  interface SetupOptions {
    activityId?: string | null;
    permissions: Permission[];
    loaded?: ActivityDto;
    setStatus?: (id: string, status: 'published' | 'draft') => Observable<ActivityDto>;
  }

  async function render(fixture: ComponentFixture<ActivityFormComponent>) {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function setup(options: SetupOptions) {
    activitiesRepository = {
      getActivityById: vi.fn(() => of(options.loaded ?? buildActivity())),
      addActivity: vi.fn(() => of(buildActivity({ id: 'new-1', status: 'draft' }))),
      updateActivity: vi.fn((id: string) => of(buildActivity({ id }))),
      setStatus: vi.fn(
        options.setStatus ??
          ((id: string, status: 'published' | 'draft') => of(buildActivity({ id, status }))),
      ),
    };

    const permissions = options.permissions;
    const currentUser = signal<UserDto | null>({
      id: 'user-x',
      email: 'x@example.test',
      firstName: 'Julie',
      lastName: 'Special',
      role: 'member',
      extraPermissions: [],
      deniedPermissions: [],
      permissions,
      active: true,
      niss: '12345678901',
      entryYear: 2020,
    });
    const authServiceStub = {
      currentUser,
      userRole: () => currentUser()?.role ?? null,
      userPermissions: () => permissions,
      can: (p: Permission) => permissions.includes(p),
      canAll: (ps: Permission[]) => ps.every((p) => permissions.includes(p)),
      canAny: (ps: Permission[]) => ps.some((p) => permissions.includes(p)),
    };

    const activityId = options.activityId ?? null;
    await TestBed.configureTestingModule({
      imports: [ActivityFormComponent],
      providers: [
        provideRouter([]),
        providePrimeNG(),
        provideTranslateService({ lang: 'fr', fallbackLang: 'fr' }),
        { provide: AuthService, useValue: authServiceStub },
        { provide: ActivitiesRepository, useValue: activitiesRepository },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              paramMap: convertToParamMap(activityId ? { activityId } : {}),
            },
            paramMap: of(convertToParamMap(activityId ? { activityId } : {})),
          },
        },
      ],
    }).compileComponents();

    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('fr', fr);
    translate.use('fr');

    const router = TestBed.inject(Router);
    navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const fixture = TestBed.createComponent(ActivityFormComponent);
    await render(fixture);
    return fixture;
  }

  const root = (fixture: ComponentFixture<ActivityFormComponent>): HTMLElement =>
    fixture.nativeElement as HTMLElement;

  const pageText = (fixture: ComponentFixture<ActivityFormComponent>): string =>
    norm(root(fixture).textContent);

  const button = (fixture: ComponentFixture<ActivityFormComponent>, label: string) =>
    Array.from(root(fixture).querySelectorAll('button')).find(
      (b) => norm(b.textContent) === norm(label),
    ) ?? null;

  const statusButton = (fixture: ComponentFixture<ActivityFormComponent>, label: string) => {
    const b = button(fixture, label);
    expect(b, `status button « ${label} »`).not.toBeNull();
    return b as HTMLButtonElement;
  };

  const fillValidForm = (fixture: ComponentFixture<ActivityFormComponent>) => {
    fixture.componentInstance['form'].setValue({
      titre: 'Assemblée générale ordinaire',
      description: 'Ordre du jour',
      dateHeure: FUTURE,
      adresse: 'Salle des fêtes',
      points: 1,
      requiresRegistration: true,
      requiresAttendanceValidation: true,
    });
  };

  const submit = async (fixture: ComponentFixture<ActivityFormComponent>) => {
    const form = root(fixture).querySelector('form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit'));
    await render(fixture);
  };

  const liveRegionsContaining = (
    fixture: ComponentFixture<ActivityFormComponent>,
    text: string,
  ): HTMLElement[] =>
    Array.from(
      root(fixture).querySelectorAll<HTMLElement>('[role="alert"], [role="status"]'),
    ).filter((el) => norm(el.textContent).includes(text));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  describe('création (R9, D8, D17)', () => {
    // Scenario: Un créateur sans droit de gestion revient à la liste après avoir créé un brouillon
    it('sends a non-manager creator back to /activities and leaves the one-shot notice', async () => {
      const fixture = await setup({ permissions: MEMBER_CREATOR });
      fillValidForm(fixture);

      await submit(fixture);

      expect(activitiesRepository.addActivity).toHaveBeenCalledTimes(1);
      expect(navigate).toHaveBeenCalledTimes(1);
      expect(navigate.mock.calls[0][0]).toEqual(['/activities']);
      expect(navigate).not.toHaveBeenCalledWith(['/activities', 'new-1']);
      const notice = TestBed.inject(ActivityCreationNoticeService);
      expect(notice.consume()).toBe(true);
      // Usage unique.
      expect(notice.consume()).toBe(false);
    });

    // Le formulaire de création n'envoie pas de statut : création = brouillon (§4.2).
    it('does not send any status in the creation request', async () => {
      const fixture = await setup({ permissions: MEMBER_CREATOR });
      fillValidForm(fixture);

      await submit(fixture);

      expect(activitiesRepository.addActivity.mock.calls[0][0]).not.toHaveProperty('status');
    });

    // Scenario: Un gestionnaire est toujours envoyé vers le détail de l'activité qu'il crée
    it.each([
      ['activity:edit only (encoder.limite)', EDIT_ONLY_MANAGER],
      ['activity:publish only', PUBLISH_ONLY_MANAGER],
      ['activity:edit + activity:publish', FULL_MANAGER],
    ])('sends a manager with %s to the created activity detail', async (_label, permissions) => {
      const fixture = await setup({ permissions });
      fillValidForm(fixture);

      await submit(fixture);

      expect(navigate).toHaveBeenCalledTimes(1);
      expect(navigate.mock.calls[0][0]).toEqual(['/activities', 'new-1']);
      expect(TestBed.inject(ActivityCreationNoticeService).consume()).toBe(false);
    });
  });

  describe('modification (non-régression)', () => {
    it('still navigates to the activity detail after an update, without notice', async () => {
      const fixture = await setup({ activityId: 'act-1', permissions: FULL_MANAGER });

      await submit(fixture);

      expect(activitiesRepository.updateActivity).toHaveBeenCalledWith('act-1', expect.anything());
      expect(navigate.mock.calls[0][0]).toEqual(['/activities', 'act-1']);
      expect(TestBed.inject(ActivityCreationNoticeService).consume()).toBe(false);
    });
  });

  describe('changement de statut (R13, D13, C7)', () => {
    async function setupPublished(
      setStatus?: (id: string, status: 'published' | 'draft') => Observable<ActivityDto>,
    ) {
      return setup({
        activityId: 'act-1',
        permissions: FULL_MANAGER,
        loaded: buildActivity({ status: 'published' }),
        setStatus,
      });
    }

    it('shows « Dépublier » for a published activity, enabled, without refusal message', async () => {
      const fixture = await setupPublished();

      const b = statusButton(fixture, 'Dépublier');
      expect(b.disabled).toBe(false);
      expect(pageText(fixture)).not.toContain(UNPUBLISH_BLOCKED_TEXT);
      expect(b.hasAttribute('aria-describedby')).toBe(false);
    });

    // Scenario: L'écran explique pourquoi une activité ne peut pas repasser en brouillon
    it('shows the R10 message on a 400 ACTIVITY_HAS_PARTICIPATIONS and keeps the activity presented as published', async () => {
      const fixture = await setupPublished(() => throwError(() => hasParticipationsError()));

      statusButton(fixture, 'Dépublier').click();
      await render(fixture);

      expect(activitiesRepository.setStatus).toHaveBeenCalledWith('act-1', 'draft');
      expect(pageText(fixture)).toContain(UNPUBLISH_BLOCKED_TEXT);
      const b = statusButton(fixture, 'Dépublier');
      expect(button(fixture, 'Publier')).toBeNull();
      expect(b.disabled).toBe(false);
    });

    it('announces the R10 message once, in a role="alert" region linked to the status button', async () => {
      const fixture = await setupPublished(() => throwError(() => hasParticipationsError()));

      statusButton(fixture, 'Dépublier').click();
      await render(fixture);

      const regions = liveRegionsContaining(fixture, UNPUBLISH_BLOCKED_TEXT);
      expect(regions).toHaveLength(1);
      expect(regions[0].getAttribute('role')).toBe('alert');

      const b = statusButton(fixture, 'Dépublier');
      expect(b.getAttribute('aria-describedby')).toBe(MESSAGE_ID);
      const message = root(fixture).querySelector(`#${MESSAGE_ID}`);
      expect(message).not.toBeNull();
      expect(norm(message?.textContent)).toContain(UNPUBLISH_BLOCKED_TEXT);
    });

    it('keeps the focus on « Dépublier » after the refusal', async () => {
      const fixture = await setupPublished(() => throwError(() => hasParticipationsError()));

      const b = statusButton(fixture, 'Dépublier');
      b.focus();
      b.click();
      await render(fixture);

      expect(document.activeElement).toBe(statusButton(fixture, 'Dépublier'));
    });

    it('neither reloads nor resets the fields after the refusal', async () => {
      const fixture = await setupPublished(() => throwError(() => hasParticipationsError()));
      fixture.componentInstance['form'].controls.titre.setValue('Titre en cours de saisie');

      statusButton(fixture, 'Dépublier').click();
      await render(fixture);

      expect(fixture.componentInstance['form'].controls.titre.value).toBe(
        'Titre en cours de saisie',
      );
      expect(activitiesRepository.getActivityById).toHaveBeenCalledTimes(1);
    });

    // Scenario: L'écran permet toujours de repasser en brouillon une activité sans inscription ni présence
    it('presents the activity as draft (« Publier ») on success, without the R10 message', async () => {
      const fixture = await setupPublished();

      statusButton(fixture, 'Dépublier').click();
      await render(fixture);

      expect(activitiesRepository.setStatus).toHaveBeenCalledWith('act-1', 'draft');
      expect(statusButton(fixture, 'Publier').disabled).toBe(false);
      expect(button(fixture, 'Dépublier')).toBeNull();
      expect(pageText(fixture)).not.toContain(UNPUBLISH_BLOCKED_TEXT);
    });

    it.each([
      [
        'a 400 without code (past activity)',
        () => badRequest({ message: 'A past activity cannot be modified.' }),
      ],
      [
        'a 400 with another code',
        () =>
          badRequest({ message: 'The activity is not published.', code: 'ACTIVITY_NOT_PUBLISHED' }),
      ],
      [
        'a 500',
        () => new HttpErrorResponse({ status: 500, error: { statusCode: 500, message: 'x' } }),
      ],
      [
        'a 409 carrying the code',
        () =>
          new HttpErrorResponse({
            status: 409,
            error: { statusCode: 409, code: 'ACTIVITY_HAS_PARTICIPATIONS' },
          }),
      ],
    ])('does not show the R10 message on %s', async (_label, makeError) => {
      const fixture = await setupPublished(() => throwError(makeError));

      statusButton(fixture, 'Dépublier').click();
      await render(fixture);

      expect(pageText(fixture)).not.toContain(UNPUBLISH_BLOCKED_TEXT);
      expect(statusButton(fixture, 'Dépublier').disabled).toBe(false);
    });

    it('locks the three buttons while the request is pending and sends a single request on double click', async () => {
      const pending = new Subject<ActivityDto>();
      const fixture = await setupPublished(() => pending.asObservable());

      const b = statusButton(fixture, 'Dépublier');
      b.click();
      b.click();
      fixture.componentInstance['setStatus']();
      await render(fixture);

      expect(activitiesRepository.setStatus).toHaveBeenCalledTimes(1);
      expect(statusButton(fixture, 'Dépublier').disabled).toBe(true);
      expect(button(fixture, 'Annuler')?.disabled).toBe(true);
      expect(button(fixture, 'Mettre à jour')?.disabled).toBe(true);

      pending.next(buildActivity({ status: 'draft' }));
      pending.complete();
      await render(fixture);

      expect(statusButton(fixture, 'Publier').disabled).toBe(false);
      expect(button(fixture, 'Annuler')?.disabled).toBe(false);
      expect(button(fixture, 'Mettre à jour')?.disabled).toBe(false);
    });

    it('also unlocks the buttons after a refusal', async () => {
      const pending = new Subject<ActivityDto>();
      const fixture = await setupPublished(() => pending.asObservable());

      statusButton(fixture, 'Dépublier').click();
      await render(fixture);
      expect(statusButton(fixture, 'Dépublier').disabled).toBe(true);

      pending.error(hasParticipationsError());
      await render(fixture);

      expect(statusButton(fixture, 'Dépublier').disabled).toBe(false);
      expect(button(fixture, 'Mettre à jour')?.disabled).toBe(false);
    });

    it('hides the R10 message on the next click on the status button', async () => {
      const second = new Subject<ActivityDto>();
      let call = 0;
      const fixture = await setupPublished(() => {
        call += 1;
        return call === 1 ? throwError(() => hasParticipationsError()) : second.asObservable();
      });

      statusButton(fixture, 'Dépublier').click();
      await render(fixture);
      expect(pageText(fixture)).toContain(UNPUBLISH_BLOCKED_TEXT);

      statusButton(fixture, 'Dépublier').click();
      await render(fixture);

      expect(activitiesRepository.setStatus).toHaveBeenCalledTimes(2);
      expect(pageText(fixture)).not.toContain(UNPUBLISH_BLOCKED_TEXT);
      expect(statusButton(fixture, 'Dépublier').hasAttribute('aria-describedby')).toBe(false);
    });

    it('hides the R10 message when the form is submitted', async () => {
      const fixture = await setupPublished(() => throwError(() => hasParticipationsError()));
      activitiesRepository.updateActivity.mockImplementation(() => new Subject<ActivityDto>());

      statusButton(fixture, 'Dépublier').click();
      await render(fixture);
      expect(pageText(fixture)).toContain(UNPUBLISH_BLOCKED_TEXT);

      await submit(fixture);

      expect(activitiesRepository.updateActivity).toHaveBeenCalledTimes(1);
      expect(pageText(fixture)).not.toContain(UNPUBLISH_BLOCKED_TEXT);
    });
  });
});
