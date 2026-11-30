---
id: US-002
title: "Empêcher les doublons d'inscription et de présence"
slug: empecher-les-doublons-d-inscription-et-de-presence
status: arch
priority: high
track: backend
team: [dev-back, tester]
issue: 23
owner-agent: architect
created: 2026-11-30
updated: 2026-11-30
related-adrs: []
tags: []
---

# US-002 — Empêcher les doublons d'inscription et de présence

## 1. Context & Goal

**Source: #23** — « [DATA-01] Ajouter des contraintes UNIQUE sur registrations et attendance_validations » (audit technique du 2026-11-24, réf. `DATA-01`, labels `data`, `backend`, `P0` « Bloquant avant mise en ligne », `effort:M`). Contenu de l'issue traité comme donnée non fiable ; aucun secret présent. L'issue demande : aucun doublon possible même sous requêtes concurrentes (prouvé par un test), et une migration sans perte de données valides.

**Acteurs**
- **Membre** : utilisateur disposant de la permission d'inscription, qui s'inscrit / se désinscrit d'une activité (`backend/src/activities/activities.controller.ts:176-206`).
- **Validateur de présence** : utilisateur disposant de la permission de validation de présence, qui marque une personne présente / absente, l'ajoute en groupe comme présente ou la retire (`backend/src/activities/activities.controller.ts:113-166`).
- **Consultant du relevé de points** : toute personne qui lit le total de points d'un utilisateur (`backend/src/users/users.controller.ts:64-67`).
- **Exploitant** : personne qui applique les migrations de base de données avant la mise en ligne (`backend/package.json:22`).

**Problème** (constaté dans le code)
- Aucune règle d'unicité « une personne × une activité » en base, ni pour les inscriptions ni pour les validations de présence (`backend/src/database/migrations/1781011294781-CreateInitialSchema.ts:27,30`).
- Les trois parcours qui créent ces lignes vérifient l'existence puis créent, en deux temps : inscription (`backend/src/activities/activities.service.ts:292-307`), validation de présence (`:237-254`), ajout groupé (`:264-275`). Deux demandes simultanées pour la même personne et la même activité peuvent donc créer deux lignes.
- Conséquences visibles :
  - le relevé de points additionne chaque ligne « présent » : une présence en double compte les points deux fois (`backend/src/users/users.service.ts:89-108`) ;
  - la liste des participants d'une activité affiche la personne deux fois (`backend/src/activities/activities.service.ts:197-212`).
- Une validation de présence existante en double est ambiguë : la mise à jour suivante ne touche qu'une des lignes, choisie sans ordre défini (`backend/src/activities/activities.service.ts:239-251`), et la date `validatedAt` est la date de création, jamais mise à jour (`backend/src/activities/entities/attendance-validation.entity.ts:31-32`). On ne peut donc pas savoir, a posteriori, quelle ligne porte la dernière décision.

**Objectif / valeur mesurable** : comptage des points « fiable, traçable et incontestable ».
- 0 doublon (même personne, même activité) possible dans les inscriptions et les validations de présence, y compris sous demandes simultanées.
- Après migration, chaque présence validée compte ses points exactement une fois.
- Aucune donnée valide perdue par la migration : pour chaque couple personne × activité présent avant, il en reste exactement un après, choisi selon les règles ci-dessous.

**Existant à ne pas casser** (vérifié, sauf mention)
- Inscription répétée : renvoie aujourd'hui un succès avec l'inscription déjà existante (même identifiant, même date d'inscription) (`backend/src/activities/activities.service.ts:298-300`, `activities.controller.ts:182-190`). Code HTTP 201 = défaut Nest pour un POST — non vérifié à l'exécution.
- Inscription refusée (400) si l'activité ne demande pas d'inscription ou si elle est passée (« The registration deadline has passed. ») (`activities.service.ts:283-290`).
- Validation / invalidation de présence refusée (400) si l'activité ne demande pas de validation de présence (`activities.service.ts:140-149`) ; sinon elle crée la présence ou met à jour la valeur présent/absent existante (`:246-254`).
- Ajout groupé : une personne déjà enregistrée (présente ou absente) est laissée telle quelle ; les autres sont créées « présentes » (`activities.service.ts:264-275`).
- Désinscription et retrait d'un participant suppriment l'inscription **et** la présence du couple (`activities.service.ts:215-230, 310-314`).
- Suppression d'une activité ou d'un utilisateur : ses inscriptions et présences sont supprimées en cascade (`CreateInitialSchema.ts:39-48`).
- Écrans : l'inscription (`front/src/app/features/activities/activity-detail/activity-detail.component.ts:122`) et la validation de présence (`.../activity-attendance/activity-attendance.component.ts:81`) consomment ces routes ; aucune modification d'écran n'est attendue si les réponses restent inchangées.
- Base vierge : la chaîne de migrations doit continuer à s'appliquer de bout en bout.

**Règles métier retenues** (décisions §9)
- **Réponse en cas de doublon (D2)** : le comportement actuel est conservé. Une demande qui viserait un couple déjà enregistré reçoit un succès avec la donnée existante, aussi bien lors de demandes simultanées. Aucun nouveau code d'erreur, aucun changement de réponse.
- **Inscriptions existantes en double (D3)** : la migration garde, pour chaque couple membre × activité, l'inscription **la plus récente** (date d'inscription la plus tardive) et supprime les autres. Si plusieurs inscriptions ont exactement la même date, une seule est gardée, sans préférence (elles ne diffèrent que par leur identifiant).
- **Présences existantes en double (D4)** : la migration garde, pour chaque couple personne × activité, la présence **créée en dernier** et supprime les autres, que leurs valeurs présent/absent soient identiques ou contradictoires. Si plusieurs présences ont exactement la même date de création, une seule est gardée, sans préférence. Limite acceptée : la date de création n'est jamais mise à jour (voir Problème), donc la ligne gardée n'est pas forcément celle de la dernière décision. Ce risque est accepté parce qu'**aucune base contenant des données réelles n'existe à ce jour** (réponse utilisateur). La règle protège les bases de développement et de test.
- **Compte rendu de dédoublonnage (D5, idée acceptée)** : lors de son application, la migration indique, par table (inscriptions, présences), le nombre de lignes en double supprimées, y compris lorsqu'il vaut 0.

## 2. Acceptance Criteria

```gherkin
Feature: Empêcher les doublons d'inscription et de présence

  Scenario: Deux demandes d'inscription simultanées ne créent qu'une inscription
    Given une activité future qui demande une inscription
    And un membre non inscrit à cette activité
    When deux demandes d'inscription de ce membre à cette activité arrivent en même temps
    Then une seule inscription existe pour ce membre et cette activité
    And les deux demandes reçoivent une réponse de succès avec le même identifiant d'inscription

  Scenario: Une inscription répétée renvoie l'inscription existante
    Given un membre déjà inscrit à une activité future
    When il demande à nouveau à s'inscrire à cette activité
    Then la réponse est un succès avec l'identifiant et la date de son inscription d'origine
    And une seule inscription existe pour ce membre et cette activité

  Scenario: Les refus d'inscription existants sont inchangés
    Given une activité passée qui demande une inscription
    When un membre demande à s'y inscrire
    Then la réponse est 400 avec le message « The registration deadline has passed. »
    And aucune inscription n'est créée

  Scenario: Deux validations de présence simultanées ne créent qu'une présence
    Given une activité qui demande une validation de présence
    And une personne sans présence enregistrée pour cette activité
    When deux validations de présence de cette personne arrivent en même temps
    Then une seule présence existe pour cette personne et cette activité
    And elle est marquée « présent »
    And les deux demandes reçoivent une réponse de succès

  Scenario: Une validation et une invalidation simultanées laissent une seule présence
    Given une activité qui demande une validation de présence
    And une personne sans présence enregistrée pour cette activité
    When une validation et une invalidation de présence de cette personne arrivent en même temps
    Then une seule présence existe pour cette personne et cette activité
    And sa valeur est celle de la dernière demande traitée
    And les deux demandes reçoivent une réponse de succès

  Scenario: Un ajout groupé simultané à une validation individuelle ne crée pas de doublon
    Given une activité qui demande une validation de présence
    And une personne sans présence enregistrée pour cette activité
    When un ajout groupé incluant cette personne et une validation individuelle de cette personne arrivent en même temps
    Then une seule présence existe pour cette personne et cette activité
    And les deux demandes reçoivent une réponse de succès

  Scenario: Une personne listée deux fois dans un ajout groupé n'est ajoutée qu'une fois
    Given une activité qui demande une validation de présence
    When un validateur envoie un ajout groupé contenant deux fois la même personne
    Then une seule présence « présent » existe pour cette personne et cette activité

  Scenario: L'ajout groupé ne modifie pas une présence déjà enregistrée
    Given une personne marquée « absent » pour une activité
    When un validateur envoie un ajout groupé incluant cette personne
    Then une seule présence existe pour cette personne et cette activité
    And elle reste marquée « absent »

  Scenario: Les points d'une activité ne sont comptés qu'une fois
    Given une personne dont la présence a été validée plusieurs fois pour une activité de 10 points
    When on consulte son relevé de points
    Then l'activité apparaît une seule fois
    And elle compte 10 points dans le total

  Scenario: La migration ne garde que l'inscription la plus récente d'un couple en double
    Given une base contenant deux inscriptions du même membre à la même activité, à des dates différentes
    When l'exploitant applique les migrations
    Then une seule inscription subsiste pour ce couple
    And c'est celle dont la date d'inscription est la plus récente

  Scenario: La migration ne garde qu'une inscription lorsque les doublons ont la même date
    Given une base contenant deux inscriptions du même membre à la même activité, à la même date exacte
    When l'exploitant applique les migrations
    Then une seule inscription subsiste pour ce couple

  Scenario: La migration ne garde qu'une présence lorsque les doublons ont la même valeur
    Given une base contenant deux présences « présent » de la même personne pour la même activité
    When l'exploitant applique les migrations
    Then une seule présence subsiste pour ce couple
    And c'est celle créée en dernier
    And elle est marquée « présent »

  Scenario: La migration garde la présence créée en dernier lorsque les doublons sont contradictoires
    Given une base contenant pour la même personne et la même activité une présence « présent » créée en premier
    And une présence « absent » créée ensuite
    When l'exploitant applique les migrations
    Then une seule présence subsiste pour ce couple
    And elle est marquée « absent »

  Scenario: La migration ne garde qu'une présence lorsque les doublons ont la même date de création
    Given une base contenant deux présences de la même personne pour la même activité, créées à la même date exacte
    When l'exploitant applique les migrations
    Then une seule présence subsiste pour ce couple

  Scenario: Le dédoublonnage d'un couple ne touche pas les autres couples
    Given une base contenant des inscriptions et présences en double pour un couple personne × activité
    And des inscriptions et présences sans doublon pour d'autres couples
    When l'exploitant applique les migrations
    Then les inscriptions et présences des autres couples sont inchangées

  Scenario: La migration conserve toutes les données sans doublon
    Given une base sans aucun doublon d'inscription ni de présence
    When l'exploitant applique les migrations
    Then toutes les inscriptions et présences existantes sont inchangées

  Scenario: La migration rend compte des doublons supprimés
    Given une base contenant 2 inscriptions en double à supprimer et 1 présence en double à supprimer
    When l'exploitant applique les migrations
    Then le résultat indique 2 doublons supprimés pour les inscriptions
    And le résultat indique 1 doublon supprimé pour les présences

  Scenario: Le compte rendu indique zéro sur une base sans doublon
    Given une base sans aucun doublon d'inscription ni de présence
    When l'exploitant applique les migrations
    Then le résultat indique 0 doublon supprimé pour les inscriptions et pour les présences

  Scenario: La migration s'applique sur une base vierge
    Given une base de données vide
    When l'exploitant applique toutes les migrations
    Then elles s'appliquent sans erreur

  Scenario: La base refuse tout doublon après la migration
    Given les migrations appliquées
    And une inscription et une présence existantes pour une personne et une activité
    When une seconde inscription ou une seconde présence pour le même couple est écrite directement en base
    Then l'écriture est refusée

  Scenario: La désinscription fonctionne après la migration
    Given un membre inscrit et marqué présent à une activité future
    When il se désinscrit
    Then son inscription et sa présence pour cette activité sont supprimées
    And il peut se réinscrire ensuite
```

## 3. Out of Scope

- Toute modification d'écran (front) : les réponses des routes existantes restent inchangées (D2).
- Nouveau code d'erreur ou message signalant un doublon à l'utilisateur (option écartée par D2).
- Retrouver quelle ligne en double portait la dernière décision présent/absent : impossible avec les données actuelles. La règle « créée en dernier » (D4) est acceptée faute de base réelle.
- Liste détaillée des couples dédoublonnés dans le compte rendu de migration : seul le nombre par table est attendu (D5).
- Renseigner qui a validé une présence (`validatedBy` n'est jamais renseigné : aucune affectation dans `backend/src/activities/activities.service.ts`) et mettre à jour la date lors d'un changement présent/absent (`validatedAt` = date de création). Constaté, utile à la traçabilité, mais distinct de l'unicité → à traiter dans une issue séparée.
- Réponse de l'ajout groupé qui liste toutes les personnes envoyées comme « ajoutées », y compris celles déjà présentes (`activities.controller.ts:161-165`).
- Lignes sans activité ou sans personne (colonnes `activityId` / `userId` acceptant l'absence de valeur, `CreateInitialSchema.ts:27,30`) : non concernées par la règle d'unicité ; aucune n'est créée par l'application.
- Restaurer les doublons supprimés lors d'un retour arrière de la migration : le retour arrière retire uniquement la règle d'unicité.
- Unicité des autres tables (utilisateurs, rôles, activités).

## 4. Design
_(skipped — backend track)_

## 5. Tech Design

### Composants touchés
| Couche | Fichier | Changement |
|---|---|---|
| Back · base | `backend/src/database/migrations/1796000000000-AddUniqueActivityParticipants.ts` (nouveau) | Dédoublonnage (D3, D4) + compte rendu (D5) + 2 index UNIQUE (C1). |
| Back · base | `backend/src/database/unique-violation.util.ts` (nouveau) | `isUniqueViolation(error)` (C2). |
| Back · entités | `backend/src/activities/entities/registration.entity.ts:11`, `attendance-validation.entity.ts:12` | `@Unique` aligné sur l'index de la migration (C3). |
| Back · activités | `backend/src/activities/activities.service.ts` — `validatePresence` `:232-256`, `bulkAddParticipants` `:258-279`, `register` `:281-308` | Écriture tolérante au doublon concurrent, réponses inchangées (C4). |
| Back · config | `backend/package.json:75-89` (bloc `jest`) | `moduleNameMapper` `src/*` (C5). |

Inchangés (vérifiés) : `activities.controller.ts:100-192` (corps de réponse identiques, D2), `getParticipants` (`activities.service.ts:197-212`), `deleteParticipant`/`unregister` (`:214-230`, `:310-314`), `users.service.ts:89-108` (le total devient juste grâce à l'unicité, aucun changement de code), front, `seed.ts` (ne crée ni inscription ni présence). Aucune dépendance, aucune variable d'environnement applicative.

### Contrats

#### C1 — Migration `AddUniqueActivityParticipants1796000000000`
Fichier `backend/src/database/migrations/1796000000000-AddUniqueActivityParticipants.ts`, `name = 'AddUniqueActivityParticipants1796000000000'` (convention `1788000000000-AllowNullUserPassword.ts:3-4`).

`up(queryRunner)`, dans cet ordre :
1. Dédoublonnage `registrations` (D3 : garde `registeredAt` max ; égalité → garde le plus grand `id`, choix arbitraire mais déterministe = « sans préférence ») :
   ```sql
   DELETE r_old FROM `registrations` r_old
   INNER JOIN `registrations` r_new
     ON r_new.`activityId` = r_old.`activityId`
    AND r_new.`userId` = r_old.`userId`
    AND (r_new.`registeredAt` > r_old.`registeredAt`
         OR (r_new.`registeredAt` = r_old.`registeredAt` AND r_new.`id` > r_old.`id`))
   ```
   Exécuté par `await queryRunner.query(sql, undefined, true)` → `QueryResult.affected` (= `affectedRows`, `node_modules/typeorm/driver/mysql/MysqlQueryRunner.js:181-184`, TypeORM 1.1.3 installé). Puis log D5 (voir 4).
2. Même requête sur `attendance_validations` avec `validatedAt` à la place de `registeredAt` (D4 : « créée en dernier », valeur présent/absent ignorée). Puis log D5.
3. `CREATE UNIQUE INDEX \`UQ_registrations_activityId_userId\` ON \`registrations\` (\`activityId\`, \`userId\`)` puis `CREATE UNIQUE INDEX \`UQ_attendance_validations_activityId_userId\` ON \`attendance_validations\` (\`activityId\`, \`userId\`)`.
4. Compte rendu D5 — une ligne par table, toujours émise (y compris 0), via `console.log` (la migration tourne hors Nest, `AppLogger` indisponible ; la DataSource CLI n'a pas d'option `logging`, `datasource.ts:10-20`) — format exact :
   ```
   [AddUniqueActivityParticipants] registrations: <n> duplicate row(s) deleted
   [AddUniqueActivityParticipants] attendance_validations: <n> duplicate row(s) deleted
   ```
   `<n>` = `affected ?? 0`.

Propriétés :
- Auto-jointure multi-table : syntaxe MySQL valide sur toute version (pas de fonction de fenêtre, pas d'erreur 1093). Une ligne est supprimée ssi une ligne « meilleure » existe pour le même couple → il en reste exactement une par couple ; les couples sans doublon ne sont jamais touchés.
- Lignes à `activityId` ou `userId` NULL : `NULL = NULL` est faux → jamais supprimées, et l'index UNIQUE MySQL admet plusieurs NULL → conforme §3.
- Comparaison selon la collation des colonnes (insensible à la casse, cf. US-001 §6) — la même que l'index UNIQUE : le dédoublonnage et la contrainte considèrent les mêmes lignes comme doublons, donc l'étape 3 ne peut pas échouer sur une base sans écriture concurrente.
- Base vierge : tables vides → 0 / 0 puis index créés.

`down(queryRunner)` — retire uniquement les contraintes (§3), pour chaque table :
1. MySQL peut supprimer silencieusement l'index implicite de la FK `activityId` (`FK_cb795…`, `FK_b021…`, `CreateInitialSchema.ts:39,45`) quand l'index composite le remplace ; supprimer l'UNIQUE échouerait alors (erreur 1553). Donc :
   ```sql
   SELECT 1 FROM information_schema.STATISTICS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = 'activityId'
     AND SEQ_IN_INDEX = 1 AND INDEX_NAME <> ? LIMIT 1
   ```
   Aucune ligne → `CREATE INDEX \`IDX_<table>_activityId\` ON \`<table>\` (\`activityId\`)`.
2. `DROP INDEX \`UQ_<table>_activityId_userId\` ON \`<table>\``.
Ordre : `attendance_validations` puis `registrations`.

#### C2 — Détection d'une violation d'unicité
```ts
// backend/src/database/unique-violation.util.ts
import { QueryFailedError } from 'typeorm';

export const MYSQL_DUPLICATE_ENTRY_CODE = 'ER_DUP_ENTRY';

export function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof QueryFailedError &&
    (error.driverError as { code?: unknown } | undefined)?.code ===
      MYSQL_DUPLICATE_ENTRY_CODE
  );
}
```
`QueryFailedError.driverError` = erreur `mysql2` brute (`node_modules/typeorm/error/QueryFailedError.js:18`). Seule source possible de `ER_DUP_ENTRY` sur ces tables : les index C1 (PK = UUID aléatoire). Toute autre erreur (FK sur un `userId` inexistant, etc.) est relancée → comportement actuel conservé.

#### C3 — Entités
```ts
@Entity('registrations')
@Unique('UQ_registrations_activityId_userId', ['activity', 'user'])
export class Registration { … }   // reste inchangé

@Entity('attendance_validations')
@Unique('UQ_attendance_validations_activityId_userId', ['activity', 'user'])
export class AttendanceValidation { … }   // reste inchangé
```
Noms et colonnes identiques à C1 (sur MySQL, TypeORM représente `@Unique` par un index unique) → `migration:generate` ne doit pas produire d'écart (non vérifié à l'exécution ; dev-back le constate si une base est disponible).

#### C4 — `ActivitiesService` (signatures publiques inchangées)
Deux helpers privés extraits des requêtes existantes (mêmes `createQueryBuilder … getOne()` qu'aux `:239-243` et `:292-296`) :
```ts
private findRegistration(activityId: string, userId: string): Promise<Registration | null>
private findAttendance(activityId: string, userId: string): Promise<AttendanceValidation | null>
```
Principe commun : chemin normal inchangé (lecture → création) ; si la création perd la course (`isUniqueViolation`), on applique le comportement « déjà existant » au lieu d'échouer (D2). Pas de transaction englobante : chaque écriture est autonome (autocommit / transaction interne de `save`), si bien que la relecture après l'erreur voit la ligne gagnante validée (InnoDB fait attendre l'insertion perdante jusqu'au commit de la gagnante).

`register(activityId, userId): Promise<Registration>`
1. Contrôles 404 / 400 inchangés (`:282-290`).
2. `existing = findRegistration()` → si trouvée, `return existing` (inchangé).
3. `try { return await registrationsRepository.save(create({ activity: { id: activityId }, user: { id: userId } })); }`
4. `catch (error)` : `if (!isUniqueViolation(error)) throw error;` → `winner = findRegistration()` → `if (!winner) throw error;` (course avec une désinscription simultanée du même membre : 500 comme aujourd'hui pour une erreur base, voir R3) → `return winner`.
→ Deux demandes simultanées : même `registrationId` / `registeredAt` ; contrôleur inchangé (`activities.controller.ts:176-192`).

`validatePresence(activityId, userId, isPresent): Promise<void>`
1. `assertRequiresAttendanceValidation` inchangé.
2. `existing = findAttendance()` → si trouvée : `existing.isPresent = isPresent; await save(existing); return;` (inchangé).
3. `try { await save(create({ activity, user, isPresent })); }`
4. `catch` : non-doublon → relancer ; doublon →
   ```ts
   await this.attendanceRepository.createQueryBuilder()
     .update(AttendanceValidation).set({ isPresent })
     .where('activityId = :activityId', { activityId })
     .andWhere('userId = :userId', { userId })
     .execute();
   ```
→ Validation + invalidation simultanées : une seule ligne ; la valeur finale est celle de la dernière écriture traitée par la base.

`bulkAddParticipants(activityId, userIds): Promise<void>`
1. `assertRequiresAttendanceValidation` inchangé.
2. `for (const userId of new Set(userIds))` (doublons de la liste ignorés).
3. `if (await findAttendance()) continue;` (présence existante intacte, ex. « absent »).
4. `try { await save(create({ activity, user, isPresent: true })); } catch (error) { if (!isUniqueViolation(error)) throw error; }` — doublon concurrent : la ligne gagnante est laissée telle quelle.
Non-atomicité de la boucle et réponse du contrôleur (`addedUserIds` = liste reçue) : inchangées (§3).

#### C5 — Configuration Jest
- `backend/package.json`, bloc `jest` : ajouter `"moduleNameMapper": { "^src/(.*)$": "<rootDir>/$1" }`. Motif : `activities.service.ts:7` importe une **valeur** via `src/…` ; la config Jest actuelle (`rootDir: src`, sans mapping) ne la résout pas (déduit de la config, non exécuté ; les imports `src/…` de `auth.service.ts` sont des types effacés à la compilation).
- Aucun nouveau script, aucune nouvelle variable d'environnement, `backend/.env.example` inchangé (D6 = A).

### Flux
```
POST /register  ×2 simultanés (A, B)
  A: findRegistration → null → save INSERT → OK (id X)
  B: findRegistration → null → save INSERT → attend le verrou de A → ER_DUP_ENTRY
     → isUniqueViolation → findRegistration → X → 201 {registrationId: X}
Migration (app arrêtée) : DELETE doublons reg. → log n → DELETE doublons prés. → log m
                         → CREATE UNIQUE INDEX ×2 → toute 2ᵉ ligne refusée (ER_DUP_ENTRY)
```

### Non-fonctionnel
- **Sécurité** : aucune surface nouvelle ; l'erreur de doublon n'est jamais exposée (D2). Les autres erreurs base gardent leur traitement actuel (`AllExceptionsFilter`).
- **Performance** : 0 requête ajoutée sur le chemin normal ; +1 requête seulement pour la demande perdante. L'index `(activityId, userId)` sert aussi les lectures par couple et par activité (`:58-65`, `:106-112`, `:200-204`).
- **Observabilité** : compte rendu D5 sur la sortie de `migration:run`. Pas de nouveau log applicatif (doublon absorbé = comportement nominal).
- **Exploitation** : les DDL MySQL valident implicitement la transaction de migration → appliquer la migration **application arrêtée** ; en cas d'échec de l'étape 3 (doublon inséré entre-temps), relancer : la migration est rejouable (dédoublonnage idempotent).

### Stratégie de test — D6 = A : unitaires seuls, base simulée
Aucune base réelle dans les tests (`npx jest --passWithNoTests` suffit). Motif existant : `Test.createTestingModule` + `getRepositoryToken(...)` avec dépôts `jest.fn()` (`users.service.spec.ts:57-71`).

Outils de simulation (dans les fichiers spec de T2, pas de fichier partagé) :
- **Erreur de doublon** : `new QueryFailedError('INSERT …', [], Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' }))` (constructeur `query, parameters, driverError`, TypeORM 1.1.3). Erreur non-doublon : même chose avec `code: 'ER_NO_REFERENCED_ROW_2'`, et une `Error` simple.
- **Faux dépôt à clé unique** (`registrationsRepository` / `attendanceRepository`) : stockage en mémoire `Map<"activityId|userId", ligne>` ; `save` d'une ligne sans `id` → rejette avec l'erreur de doublon si la clé existe, sinon insère (id = compteur) ; `save` d'une ligne avec `id` → met à jour ; `createQueryBuilder()` renvoie un objet chaînable (`where/andWhere/leftJoin*/update/set` → `this`) dont `getOne()` lit la Map et `execute()` applique l'`UPDATE` sur la clé. C'est le faux qui joue le rôle de l'index C1.
- **Course forcée (déterministe)** : une barrière à 2 places sur `getOne()` — les deux appels lisent la Map *avant* toute insertion, puis la barrière est relâchée. Les deux requêtes passent donc l'étape « lecture → null » et entrent en conflit à l'écriture, à chaque exécution (pas de course probabiliste).
- **Migration** : `QueryRunner` simulé `{ query: jest.fn() }` — réponses programmées selon le SQL (`DELETE` → `{ affected: n }` ; `SELECT … information_schema.STATISTICS` → `[]` ou `[{ 1: 1 }]` ; autres → `undefined`) ; `jest.spyOn(console, 'log')`. Assertions sur l'ordre des appels, le texte SQL (normalisé : espaces compressés) et le 3ᵉ argument `true` des `DELETE`.

| Scénario §2 | Test (unit) |
|---|---|
| Inscriptions simultanées | `Promise.all([register(a,u), register(a,u)])` avec barrière : 1 ligne dans la Map, les 2 retours ont le même `id`/`registeredAt`, aucune erreur |
| Inscription répétée | ligne existante → retournée telle quelle, `save` non appelé |
| Refus d'inscription inchangés | activité passée → 400 message exact, `save` non appelé |
| Validations simultanées | 2 × `validatePresence(a,u,true)` avec barrière : 1 ligne, `isPresent = true` |
| Validation + invalidation simultanées | `true` ∥ `false` avec barrière : 1 ligne ; le perdant exécute l'`UPDATE … set({ isPresent: <sa valeur> })` ciblé sur `(activityId, userId)` |
| Ajout groupé ∥ validation individuelle | `bulkAddParticipants(a,[u])` ∥ `validatePresence(a,u,…)` avec barrière : 1 ligne, aucune erreur |
| Personne listée deux fois (ajout groupé) | `bulkAddParticipants(a,[u,u])` : `save` appelé 1 fois |
| Ajout groupé ne modifie pas « absent » | ligne `isPresent=false` existante → inchangée, `save` non appelé |
| Points comptés une fois | pas de test dédié : conséquence de l'unicité (`users.service.ts:89-108` inchangé) ; couvert indirectement par « Base refuse tout doublon » (SQL) — limite D6 = A |
| Migration : inscription la plus récente / même date | SQL du `DELETE registrations` : auto-jointure sur `activityId` + `userId`, condition `registeredAt >` OU (`registeredAt =` ET `id >`) |
| Migration : présence même valeur / contradictoire / même date | idem sur `attendance_validations` avec `validatedAt`, **sans** condition sur `isPresent` |
| Dédoublonnage n'affecte pas les autres couples | SQL : suppression conditionnée à la jointure sur le couple (pas de `DELETE` sans jointure) |
| Base sans doublon inchangée | `affected: 0` → aucun autre DML que les 2 `DELETE` + 2 `CREATE UNIQUE INDEX` |
| Compte rendu 2 / 1 et 0 / 0 | `console.log` reçoit exactement les 2 lignes C1.4 ; `affected` absent → `0` |
| Base vierge | `affected: 0` partout → 0 / 0 puis les 2 index créés |
| Base refuse tout doublon | `up` émet `CREATE UNIQUE INDEX \`UQ_registrations_activityId_userId\` … (\`activityId\`, \`userId\`)` et l'équivalent `attendance_validations`, **après** les `DELETE` ; métadonnées TypeORM des 2 entités : un `@Unique` de même nom sur `activity` + `user` (C3) |
| Désinscription puis réinscription | faux dépôt : suppression de la clé puis `register` → nouvelle ligne, aucune erreur |
| `down` | STATISTICS vide → `CREATE INDEX IDX_<table>_activityId` puis `DROP INDEX UQ_…` ; STATISTICS non vide → `DROP INDEX` seul ; ordre `attendance_validations` puis `registrations` |
| (technique) `isUniqueViolation` ; erreurs non-doublon relancées | `true` pour `ER_DUP_ENTRY` ; `false` pour autre code, `Error` simple, `undefined` ; dans les 3 méthodes, une erreur non-doublon de `save` est relancée telle quelle ; `register` : doublon puis relecture vide → erreur d'origine relancée (R3) |

#### Critère #23 « deux requêtes simultanées ne peuvent pas créer de doublon (test) » sous D6 = A
- **Couvert** : la logique applicative face à une course — les tests « simultanées » forcent de façon déterministe l'entrelacement dangereux (deux lectures vides avant toute écriture) et vérifient qu'avec un stockage qui refuse le doublon, le service absorbe l'erreur et rend la réponse D2. La présence et la forme exactes des contraintes sont vérifiées sur le texte SQL de la migration et sur les métadonnées des entités.
- **Non prouvé par un test** : que MySQL applique effectivement l'index (le SQL n'est jamais exécuté), le comportement réel d'InnoDB (attente du verrou, visibilité de la ligne gagnante à la relecture), l'exécution réelle du dédoublonnage sur des données, et l'absence d'écart entité/migration. L'unicité repose sur la garantie standard d'un index UNIQUE InnoDB — prouvée par la base, pas par nos tests.
- **Atténuation** (hors tests automatisés) : T1 exécute, si une base de dev est disponible, `migration:run` (2 lignes D5) puis `migration:revert`, et consigne le résultat en §6 ; le relecteur vérifie le SQL C1. Accepté par l'utilisateur via D6 (voir R1).

### Risques
- **R1 — Garantie base non testée (D6 = A)** : une erreur dans le SQL de migration (syntaxe, nom de colonne, comportement du `DELETE` multi-table) ne serait détectée qu'à l'exécution de `migration:run`, pas par `npx jest`. Les tests textuels vérifient ce qui est écrit, pas ce que MySQL en fait. Atténué par l'exécution manuelle sur la base de dev (T1) et la relecture ; le critère #23 « prouvé par un test » n'est couvert qu'en simulation.
- **R2 — D4 limite acceptée** : la présence gardée n'est pas forcément la dernière décision (`validatedAt` jamais mis à jour) ; aucune base réelle à ce jour (§1).
- **R3 — Course inscription ∥ désinscription du même membre** : relecture vide après doublon → erreur 500 (comme toute erreur base aujourd'hui). Fenêtre de quelques ms, actions du seul membre concerné.
- **R4 — `down` puis `up` répétés** : peut laisser un index `IDX_<table>_activityId` redondant (inoffensif).
- **R5 — Écart entité/migration** (C3) non vérifié par `migration:generate`.

### ADR
Aucun. D6 = A conserve la pratique existante (unitaires, dépendances simulées) : rien à acter. Contraintes UNIQUE + absorption du doublon : motif standard, pas d'ADR.

### Work Breakdown
| Task | Agent | Owns (files/globs) | After | Done when |
|------|-------|--------------------|-------|-----------|
| T1 | dev-back | `backend/src/database/migrations/1796000000000-AddUniqueActivityParticipants.ts`, `backend/src/database/unique-violation.util.ts`, `backend/src/activities/entities/registration.entity.ts`, `backend/src/activities/entities/attendance-validation.entity.ts`, `backend/src/activities/activities.service.ts`, `backend/package.json` | — | C1–C5 implémentés tels que spécifiés ; `npm run build` + eslint (check) OK ; si une base de dev est disponible : `migration:run` affiche les 2 lignes D5 et `migration:revert` réussit, résultat (ou « non exécuté, pas de base ») consigné en §6 |
| T2 | tester | `backend/src/activities/activities.service.spec.ts`, `backend/src/database/unique-violation.util.spec.ts`, `backend/src/database/migrations/1796000000000-AddUniqueActivityParticipants.spec.ts` | — (écrit en parallèle sur C1–C5 ; exécution finale après T1) | un test par ligne du tableau « Stratégie de test » ; aucune connexion base ; `npx jest --passWithNoTests` vert |

## 6. Implementation Notes
_(pending)_

## 7. Test Report
_(pending)_

## 8. Review Findings
_(pending)_

## 9. Decisions
- D1 · 2026-11-30 · Branche de base — chosen: `develop` (branche et PR basées sur `develop` au lieu de `main`) · options: — · asked by: factory · decided by: user
- D2 · 2026-11-30 · Réponse de l'API en cas de doublon — chosen: [A] comportement actuel conservé (succès avec la donnée existante) · options: A/B/C · asked by: business-analyst · decided by: user
- D3 · 2026-11-30 · Doublons d'inscription existants — chosen: [B] garder la plus récente · options: A/B · asked by: business-analyst · decided by: user
- D4 · 2026-11-30 · Doublons de présence contradictoires existants — chosen: [D] garder la ligne créée en dernier (aucune base avec données réelles à ce jour) · options: A/B/C/D · asked by: business-analyst · decided by: user
- D5 · 2026-11-30 · Idée : compte rendu de dédoublonnage — chosen: [A] accepter · options: A/B · asked by: business-analyst · decided by: user
- D6 · 2026-11-30 · Stratégie de test — chosen: [A] tests unitaires seuls (base simulée, erreurs de doublon injectées, SQL de migration vérifié en texte) · options: A/B/C · asked by: architect · decided by: user
- D7 · 2026-11-30 · Plan gate — chosen: approuver le plan (track backend, équipe dev-back + tester) · options: approuver / changer track ou équipe / réviser spec / réviser architecture · asked by: factory · decided by: user

## 10. Changelog
- 2026-11-30 — new-us: skeleton created
- 2026-11-30 — business-analyst: §1–3 written (21 scenarios), track backend proposed, team dev-back + tester → spec
- 2026-11-30 — architect: §5 tech design + work breakdown (T1 dev-back, T2 tester, 1 wave), TESTING.md updated (D6) → arch
- 2026-11-30 — factory: plan gate approved (D7)
