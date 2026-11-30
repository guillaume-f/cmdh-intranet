import { DOCUMENT } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MenuItem } from 'primeng/api';
import { BreadcrumbModule } from 'primeng/breadcrumb';
import { ButtonModule } from 'primeng/button';
import { DatePickerModule } from 'primeng/datepicker';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { SelectModule } from 'primeng/select';
import { TextareaModule } from 'primeng/textarea';
import { ToggleSwitchModule } from 'primeng/toggleswitch';
import { finalize } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { ActivitiesRepository } from '../../../repositories/activities/activities.repository';
import { ActivityDto } from '../../../repositories/activities/activity.model';
import {
  ACTIVITY_ERROR_CODES,
  hasApiErrorCode,
} from '../../../repositories/activities/activity-error.model';
import { PageHeaderComponent } from '../../shell/page-header.component';
import { ActivityCreationNoticeService } from '../activity-creation-notice.service';
import { ACTIVITY_MANAGER_PERMISSIONS } from '../activity-permissions';
import { toActivityDtoRequest } from './activity-form.converter';
import { ActivityForm, ActivityFormValue } from './models/activity-form.model';

@Component({
  selector: 'app-activity-form',
  imports: [
    ReactiveFormsModule,
    InputTextModule,
    TextareaModule,
    DatePickerModule,
    MessageModule,
    SelectModule,
    ButtonModule,
    ToggleSwitchModule,
    TranslatePipe,
    BreadcrumbModule,
    PageHeaderComponent,
  ],
  templateUrl: './activity-form.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ActivityFormComponent implements OnInit {
  private readonly activatedRoute = inject(ActivatedRoute);
  private readonly fb = inject(FormBuilder);
  private readonly activitiesRepository = inject(ActivitiesRepository);
  private readonly authService = inject(AuthService);
  private readonly creationNotice = inject(ActivityCreationNoticeService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);

  protected readonly activityId = signal(
    this.activatedRoute.snapshot.paramMap.get('activityId') ?? '',
  );
  private readonly activity = signal<ActivityDto | null>(null);
  protected readonly isEditMode = computed(() => !!this.activityId());
  protected readonly isLoading = signal(false);
  /** R13: R10 refusal message visible. */
  protected readonly unpublishBlocked = signal(false);
  private readonly statusButton = viewChild<ElementRef<HTMLButtonElement>>('statusButton');

  protected readonly pointsOptions = [0, 1, 3, 5];

  protected readonly breadcrumbItems: MenuItem[] = [
    { label: this.translate.instant('ACTIVITIES.BREADCRUMB.LIST'), routerLink: '/activities' },
    {
      label: this.translate.instant(
        this.isEditMode() ? 'ACTIVITIES.BREADCRUMB.EDIT' : 'ACTIVITIES.BREADCRUMB.NEW',
      ),
    },
  ];

  protected readonly form: FormGroup<ActivityForm> = this.fb.group({
    titre: ['', [Validators.required, Validators.maxLength(200)]],
    description: ['', [Validators.required]],
    dateHeure: [null as Date | null, [Validators.required]],
    adresse: ['', [Validators.required]],
    points: [0, [Validators.required]],
    requiresRegistration: [true, [Validators.required]],
    requiresAttendanceValidation: [true, [Validators.required]],
  });

  protected readonly pageTitleKey = computed(() =>
    this.isEditMode() ? 'ACTIVITIES.BREADCRUMB.EDIT' : 'ACTIVITIES.BREADCRUMB.NEW',
  );

  protected readonly submitLabelKey = computed(() =>
    this.isEditMode() ? 'ACTIONS.UPDATE' : 'ACTIONS.SUBMIT',
  );

  protected readonly publishLabelKey = computed(() =>
    this.activity()?.status === 'draft' ? 'ACTIONS.PUBLISH' : 'ACTIONS.UNPUBLISH',
  );

  ngOnInit(): void {
    this.loadActivityForEdit();
  }

  protected submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.unpublishBlocked.set(false);
    this.isLoading.set(true);

    const formValue = this.form.getRawValue() as ActivityFormValue;
    const request = toActivityDtoRequest(formValue);
    const isCreation = !this.isEditMode();

    const request$ = isCreation
      ? this.activitiesRepository.addActivity(request)
      : this.activitiesRepository.updateActivity(this.activityId(), request);

    request$
      .pipe(
        finalize(() => this.isLoading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((activity: ActivityDto) => {
        // R9 / D8: a non-manager cannot open the draft they created, send them back to the list.
        if (isCreation && !this.authService.canAny(ACTIVITY_MANAGER_PERMISSIONS)) {
          this.creationNotice.markPendingPublication();
          void this.router.navigate(['/activities']);
          return;
        }
        void this.router.navigate(['/activities', activity.id]);
      });
  }

  protected cancel(): void {
    void this.router.navigate(['/activities', this.activityId()]);
  }

  protected setStatus(): void {
    const activity = this.activity();
    if (this.isLoading() || !activity) {
      return;
    }

    const hadFocus = this.document.activeElement === this.statusButton()?.nativeElement;
    this.unpublishBlocked.set(false);
    this.isLoading.set(true);

    this.activitiesRepository
      .setStatus(this.activityId(), activity.status === 'draft' ? 'published' : 'draft')
      .pipe(
        finalize(() => {
          this.isLoading.set(false);
          if (hadFocus) {
            this.refocusStatusButton();
          }
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (updated: ActivityDto) => this.activity.set(updated),
        error: (error: unknown) => {
          // R13: only the R10 refusal is shown; other errors are unchanged (§3).
          if (hasApiErrorCode(error, ACTIVITY_ERROR_CODES.HAS_PARTICIPATIONS)) {
            this.unpublishBlocked.set(true);
          }
        },
      });
  }

  /** A button that becomes `disabled` loses focus; §4.3 keeps it on the status button. */
  private refocusStatusButton(): void {
    afterNextRender(() => this.statusButton()?.nativeElement.focus(), { injector: this.injector });
  }

  private loadActivityForEdit(): void {
    if (!this.activityId()) {
      return;
    }

    this.isLoading.set(true);

    this.activitiesRepository
      .getActivityById(this.activityId())
      .pipe(
        finalize(() => this.isLoading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((activity: ActivityDto) => {
        this.activity.set(activity);
        this.form.patchValue({
          titre: activity.title,
          description: activity.description ?? '',
          dateHeure: activity.datetime,
          adresse: activity.location ?? '',
          points: activity.points,
          requiresRegistration: activity.requiresRegistration ?? true,
          requiresAttendanceValidation: activity.requiresAttendanceValidation ?? true,
        });
      });
  }
}
