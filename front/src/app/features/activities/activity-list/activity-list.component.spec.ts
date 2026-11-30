import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { providePrimeNG } from 'primeng/config';
import { of } from 'rxjs';
import fr from '../../../../assets/i18n/fr.json';
import { AuthService } from '../../../core/auth/auth.service';
import { Permission } from '../../../core/auth/permissions.type';
import { UserDto } from '../../../core/auth/user.model';
import { ActivitiesRepository } from '../../../repositories/activities/activities.repository';
import { ActivityDto } from '../../../repositories/activities/activity.model';
import { ActivityCreationNoticeService } from '../activity-creation-notice.service';
import { ActivityListComponent } from './activity-list.component';

// US-004 · C5 — Message « Activité créée, en attente de publication » sur la liste (R9, D8, D17)
// + non-régression : la liste affiche ce que renvoie le back (filtrage des brouillons côté back).
// Textes comparés sans tenir compte de la casse (D20).
describe('ActivityListComponent (US-004 C5)', () => {
  const NOW = new Date('2026-06-15T10:00:00Z');
  const FUTURE = new Date('2026-07-01T18:00:00Z');

  const CREATED_TEXT = 'activité créée, en attente de publication';
  const NOT_FOUND_TEXT = 'activité introuvable ou indisponible';

  const MEMBER_CREATOR: Permission[] = [
    'activity:read',
    'activity:create',
    'registration:create',
    'registration:read',
    'registration:delete',
  ];
  const MANAGER: Permission[] = ['activity:read', 'activity:edit', 'activity:publish'];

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

  let activitiesRepository: { getAllActivities: ReturnType<typeof vi.fn> };

  async function render(fixture: ComponentFixture<ActivityListComponent>) {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function configure(permissions: Permission[], activities: ActivityDto[]) {
    activitiesRepository = { getAllActivities: vi.fn(() => of(activities)) };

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

    await TestBed.configureTestingModule({
      imports: [ActivityListComponent],
      providers: [
        provideRouter([]),
        providePrimeNG(),
        provideTranslateService({ lang: 'fr', fallbackLang: 'fr' }),
        { provide: AuthService, useValue: authServiceStub },
        { provide: ActivitiesRepository, useValue: activitiesRepository },
      ],
    }).compileComponents();

    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('fr', fr);
    translate.use('fr');
  }

  async function createList() {
    const fixture = TestBed.createComponent(ActivityListComponent);
    await render(fixture);
    return fixture;
  }

  const root = (fixture: ComponentFixture<ActivityListComponent>): HTMLElement =>
    fixture.nativeElement as HTMLElement;

  const pageText = (fixture: ComponentFixture<ActivityListComponent>): string =>
    norm(root(fixture).textContent);

  const liveRegionsContaining = (
    fixture: ComponentFixture<ActivityListComponent>,
    text: string,
  ): HTMLElement[] =>
    Array.from(
      root(fixture).querySelectorAll<HTMLElement>('[role="alert"], [role="status"]'),
    ).filter((el) => norm(el.textContent).includes(text));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    // jsdom n'implémente pas ResizeObserver, utilisé par p-tablist (PrimeNG Tabs).
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      },
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  describe('message après création (R9, D17)', () => {
    // Scenario: Un créateur sans droit de gestion revient à la liste après avoir créé un brouillon
    it('shows « Activité créée, en attente de publication » when arriving from a non-manager creation', async () => {
      await configure(MEMBER_CREATOR, [buildActivity()]);
      TestBed.inject(ActivityCreationNoticeService).markPendingPublication();

      const fixture = await createList();

      const text = pageText(fixture);
      expect(text).toContain(CREATED_TEXT);
      expect(text).not.toContain(NOT_FOUND_TEXT);
    });

    it('announces the message once, in a role="status" region, without close button', async () => {
      await configure(MEMBER_CREATOR, []);
      TestBed.inject(ActivityCreationNoticeService).markPendingPublication();

      const fixture = await createList();

      const regions = liveRegionsContaining(fixture, CREATED_TEXT);
      expect(regions).toHaveLength(1);
      expect(regions[0].getAttribute('role')).toBe('status');
      expect(regions[0].closest('[role="alert"]')).toBeNull();
      expect(regions[0].querySelector('button')).toBeNull();
    });

    it('consumes the notice: it is not left for a later visit', async () => {
      await configure(MEMBER_CREATOR, []);
      const notice = TestBed.inject(ActivityCreationNoticeService);
      notice.markPendingPublication();

      await createList();

      expect(notice.consume()).toBe(false);
    });

    it('keeps the message while switching tabs (« À venir » / « Passées »)', async () => {
      await configure(MEMBER_CREATOR, [buildActivity()]);
      TestBed.inject(ActivityCreationNoticeService).markPendingPublication();
      const fixture = await createList();

      const pastTab = Array.from(root(fixture).querySelectorAll<HTMLElement>('p-tab')).find(
        (t) => norm(t.textContent) === 'passées',
      );
      expect(pastTab).toBeDefined();
      pastTab?.click();
      await render(fixture);

      expect(pastTab?.getAttribute('aria-selected')).toBe('true');
      expect(pageText(fixture)).toContain(CREATED_TEXT);
    });

    it('does not show the message when the list is opened normally (menu, link, reload)', async () => {
      await configure(MEMBER_CREATOR, [buildActivity()]);

      const fixture = await createList();

      expect(pageText(fixture)).not.toContain(CREATED_TEXT);
    });

    it('does not show the message again on a second visit of the list', async () => {
      await configure(MEMBER_CREATOR, []);
      TestBed.inject(ActivityCreationNoticeService).markPendingPublication();

      const first = await createList();
      expect(pageText(first)).toContain(CREATED_TEXT);
      first.destroy();

      const second = await createList();
      expect(pageText(second)).not.toContain(CREATED_TEXT);
    });
  });

  describe('affichage de ce que renvoie le back (non-régression)', () => {
    // Scenario: Un membre ne voit que les activités publiées dans la liste (côté écran : aucun filtre front)
    it('lists exactly the activities returned by the API, without draft badge for published ones', async () => {
      await configure(MEMBER_CREATOR, [buildActivity()]);

      const fixture = await createList();

      expect(activitiesRepository.getAllActivities).toHaveBeenCalledTimes(1);
      expect(pageText(fixture)).toContain(norm('Messe de Pâques à la gériatrie'));
      expect(pageText(fixture)).not.toContain('brouillon');
    });

    // Scenario: Un gestionnaire qui peut modifier sans publier voit les brouillons (côté écran : badge)
    it('shows the « Brouillon » badge on drafts returned to a manager', async () => {
      await configure(MANAGER, [
        buildActivity(),
        buildActivity({ id: 'draft-1', title: 'Assemblée générale ordinaire', status: 'draft' }),
      ]);

      const fixture = await createList();

      const text = pageText(fixture);
      expect(text).toContain(norm('Messe de Pâques à la gériatrie'));
      expect(text).toContain(norm('Assemblée générale ordinaire'));
      expect(text).toContain('brouillon');
    });

    // Scenario: Un membre s'inscrit toujours à une activité publiée (« la liste indique qu'il est inscrit »)
    it('still shows « Inscrit » for an activity the member is registered to', async () => {
      await configure(MEMBER_CREATOR, [buildActivity({ isRegistered: true, registeredAt: NOW })]);

      const fixture = await createList();

      expect(pageText(fixture)).toContain('inscrit');
      expect(pageText(fixture)).not.toContain('non inscrit');
    });
  });
});
