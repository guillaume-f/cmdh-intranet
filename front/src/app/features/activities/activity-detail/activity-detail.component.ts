import { DatePipe } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import dayjs from 'dayjs';
import { ConfirmationService, MenuItem } from 'primeng/api';
import { BreadcrumbModule } from 'primeng/breadcrumb';
import { ButtonDirective } from 'primeng/button';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import {
  BehaviorSubject,
  catchError,
  EMPTY,
  filter,
  finalize,
  map,
  of,
  switchMap,
  tap,
} from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { ActivitiesRepository } from '../../../repositories/activities/activities.repository';
import { isNotFoundError } from '../../../repositories/activities/activity-error.model';
import { PageHeaderComponent } from '../../shell/page-header.component';
import { ActivityAttendanceComponent } from './activity-attendance/activity-attendance.component';

@Component({
  selector: 'app-activity-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BreadcrumbModule,
    ConfirmDialogModule,
    DatePipe,
    ButtonDirective,
    RouterLink,
    ActivityAttendanceComponent,
    TranslatePipe,
    PageHeaderComponent,
  ],
  templateUrl: './activity-detail.component.html',
  providers: [ConfirmationService],
})
export class ActivityDetailComponent {
  private readonly activatedRoute = inject(ActivatedRoute);
  private readonly authService = inject(AuthService);
  private readonly activitiesRepository = inject(ActivitiesRepository);
  private readonly confirmationService = inject(ConfirmationService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly translateService = inject(TranslateService);

  protected readonly isSubmitting = signal(false);
  /** R5 / D19: set on a 404 (detail load or register); takes precedence over `activity()`. */
  protected readonly notFound = signal(false);
  private readonly backLink = viewChild<ElementRef<HTMLAnchorElement>>('backLink');

  private readonly refreshDataSource = new BehaviorSubject<void>(void 0);
  private readonly refreshData$ = this.refreshDataSource.asObservable();

  protected readonly activityId = toSignal(
    this.activatedRoute.paramMap.pipe(
      map((params) => params.get('activityId')),
      map((value) => value ?? ''),
      tap(() => this.refreshDataSource.next()),
    ),
    { initialValue: '' },
  );

  protected readonly breadcrumbItems = computed<MenuItem[]>(() => {
    const items: MenuItem[] = [
      {
        label: this.translateService.instant('ACTIVITIES.BREADCRUMB.LIST'),
        routerLink: '/activities',
      },
    ];
    const activity = this.activity();
    if (activity && !this.notFound()) {
      items.push({ label: activity.title });
    }
    return items;
  });

  protected readonly activity = toSignal(
    this.refreshData$.pipe(
      filter(() => !!this.activityId()),
      tap(() => this.notFound.set(false)),
      switchMap(() =>
        this.activitiesRepository.getActivityById(this.activityId()).pipe(
          catchError((error: unknown) => {
            if (isNotFoundError(error)) {
              this.notFound.set(true);
              return of(null);
            }
            // D18: other errors keep the current behaviour (stays on « Chargement… »).
            return EMPTY;
          }),
        ),
      ),
    ),
    { initialValue: null },
  );

  protected canRegister = signal(this.authService.can('registration:create'));
  protected canDelete = signal(this.authService.can('activity:delete'));
  protected canEdit = signal(this.authService.can('activity:edit'));
  protected canValidateAttendance = signal(this.authService.can('attendance:validate'));

  protected readonly isFutureActivity = computed(() => {
    const activity = this.activity();
    if (!activity) return false;
    return dayjs(activity.datetime).isAfter(dayjs());
  });

  protected readonly canEditActivity = computed(() => this.canEdit() && this.isFutureActivity());
  protected readonly canDeleteActivity = computed(
    () => this.canDelete() && this.isFutureActivity(),
  );
  private readonly isAttendanceValidationAvailable = computed(() => {
    const activity = this.activity();
    if (!activity) return false;
    return (
      activity.status === 'published' &&
      activity.requiresAttendanceValidation &&
      dayjs(activity.datetime).isBefore(dayjs(), 'day')
    );
  });
  protected readonly canValidateAttendanceForActivity = computed(
    () => this.canValidateAttendance() && this.isAttendanceValidationAvailable(),
  );

  protected onEdit(): void {
    if (!this.activityId()) {
      return;
    }

    void this.router.navigate(['/activities', this.activityId(), 'edit']);
  }

  protected onRegister(): void {
    if (!this.activityId() || this.isSubmitting()) {
      return;
    }

    this.isSubmitting.set(true);

    this.activitiesRepository
      .register(this.activityId())
      .pipe(
        finalize(() => this.isSubmitting.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => this.refreshDataSource.next(),
        error: (error: unknown) => {
          // D19: a 404 means the activity became hidden; other errors are unchanged (no handling).
          if (isNotFoundError(error)) {
            this.showNotFoundAndFocusBack();
          }
        },
      });
  }

  /** D19 / WCAG 2.4.3: the focused « S'inscrire » button leaves the DOM, move focus to the back link. */
  private showNotFoundAndFocusBack(): void {
    this.notFound.set(true);
    afterNextRender(() => this.backLink()?.nativeElement.focus(), { injector: this.injector });
  }

  protected onDelete(): void {
    if (!this.activityId() || this.isSubmitting()) {
      return;
    }

    this.confirmationService.confirm({
      header: 'Confirmer la suppression',
      message: 'Voulez-vous vraiment supprimer cette activite ?',
      acceptLabel: 'Supprimer',
      rejectLabel: 'Annuler',
      acceptButtonStyleClass: 'p-button-danger',
      accept: () => this.deleteActivity(),
    });
  }

  private deleteActivity(): void {
    if (!this.activityId() || this.isSubmitting()) {
      return;
    }

    this.isSubmitting.set(true);

    this.activitiesRepository
      .deleteActivity(this.activityId())
      .pipe(
        finalize(() => this.isSubmitting.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => {
        void this.router.navigate(['/activities']);
      });
  }

  protected onUnregister(): void {
    if (!this.activityId() || this.isSubmitting()) {
      return;
    }

    this.isSubmitting.set(true);

    this.activitiesRepository
      .unregister(this.activityId())
      .pipe(
        finalize(() => this.isSubmitting.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => {
        this.refreshDataSource.next();
      });
  }
}
