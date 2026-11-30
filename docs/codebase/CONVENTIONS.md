# Conventions

## Common
- TypeScript, single quotes, 2-space indent (`front/.editorconfig`, `backend/.prettierrc`, `front/.prettierrc`).
- Prettier: backend `trailingComma: all`, default width 80; front `printWidth: 100`, Angular parser for HTML.
- kebab-case file names with a role suffix: `*.module.ts`, `*.controller.ts`, `*.service.ts`, `*.entity.ts`, `*.dto.ts`, `*.request.ts`, `*.component.ts`, `*.repository.ts`, `*.model.ts`, `*.routes.ts`.
- Commit messages: short, mostly French, no prefix convention (`git log`).

## Backend
- ESLint `recommendedTypeChecked` + Prettier as error (`backend/eslint.config.mjs`).
- One Nest module per feature; controllers stay thin and delegate to the service (`backend/src/users/users.controller.ts`).
- Every controller: `@ApiTags`, `@ApiBearerAuth('access-token')`, `@UseGuards(JwtAuthGuard, PermissionsGuard)`; every route declares its `@Permissions(PERMISSIONS.X)` or `@SelfOrPermission(...)` and Swagger response type (`backend/src/users/users.controller.ts:32-80`).
- DTOs validated with `class-validator`; responses mapped to `*ResponseDto` classes, entities never returned raw.
- Entities: UUID primary keys `@PrimaryGeneratedColumn('uuid')`, snake_case plural table names (`backend/src/activities/entities/attendance-validation.entity.ts:12-14`).
- Schema changes: new migration `<timestamp>-PascalName.ts`, class `PascalName<timestamp>` (`backend/src/database/migrations/1788000000000-AllowNullUserPassword.ts:3`). Never `synchronize`.
- The `migrations` globs (`backend/src/database/datasource.ts`, `backend/src/app.module.ts`) must exclude `*.spec.ts`: `migrations/!(*.spec){.ts,.js}`. A co-located migration spec would otherwise be loaded as a migration and break the CLI (US-002).
- New env var → add to `AppEnvironment` + `validateEnvironment` and `backend/.env.example`.
- A business refusal the front must recognise carries a stable `code` (`UPPER_SNAKE_CASE`, domain prefix, e.g. `ACTIVITY_NOT_PUBLISHED`) next to `message`: codes declared once per module in `<module>-errors.ts`, thrown as `new BadRequestException({ statusCode, error, message, code })`. `message` stays free English text; never branch on it. Refusals the front does not need to tell apart, and 404s, get no code (ADR-0002, `backend/src/activities/activity-errors.ts`).

## Front
- Standalone components, `ChangeDetectionStrategy.OnPush`, `inject()` instead of constructor DI, external `templateUrl` (`front/src/app/features/users/user-list/user-list.component.ts:10-17`).
- State with signals (`signal`, `computed`, `toSignal`); class members `protected readonly` for template use.
- HTTP only in `repositories/<domain>/<domain>.repository.ts`, `providedIn: 'root'`, base URL `${environment.apiUrl}/<resource>` (`front/src/app/repositories/users/users.repository.ts:9-14`).
- Features lazy-loaded via `<feature>.routes.ts` (`front/src/app/app.routes.ts`).
- UI with PrimeNG components + Tailwind utilities; theme in `front/src/app/theme.config.ts`.
- User-facing text via ngx-translate keys, French only (`front/src/assets/i18n/fr.json`, `front/src/assets/i18n/auth/fr.json`).
- Permission-gated UI via `authService.can('<resource>:<action>')`, keys mirror backend `PERMISSIONS`.
- API error codes: copy the backend strings into `repositories/<domain>/<entity>-error.model.ts` and read them from `HttpErrorResponse.error.code`; never compare the `message` text (ADR-0002, `front/src/app/repositories/activities/activity-error.model.ts`).
- Lint: `front/eslint.config.mjs` (angular-eslint recommended + template accessibility). A rule is never turned off; a rule whose fix would change behaviour is set to `warn` with the reason next to it (US-003 D3). Prettier runs with `--end-of-line auto` (Windows checkouts are CRLF).

## History
- 2026-11-23 — onboard
- 2026-11-30 — US-002: migration globs exclude spec files
- 2026-11-30 — US-003: front lint rule policy and Prettier end-of-line option
- 2026-11-30 — US-004: business error `code` field (ADR-0002)
