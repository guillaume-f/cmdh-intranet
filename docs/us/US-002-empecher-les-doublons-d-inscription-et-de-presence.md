---
id: US-002
title: "Empêcher les doublons d'inscription et de présence"
slug: empecher-les-doublons-d-inscription-et-de-presence
status: done
priority: high
track: backend
team: [dev-back, tester]
issue: 23
owner-agent: finalizer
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
| Back · config | `backend/src/database/datasource.ts:18`, `backend/src/app.module.ts:26` | Glob `migrations` excluant les `*.spec.ts` co-localisés (C6, ajout après retour de build). |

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

#### C6 — Globs de migrations : exclure les specs (retour de build)
Constat (§6 dev-back) : le glob `migrations/*{.ts,.js}` charge `1796000000000-AddUniqueActivityParticipants.spec.ts` comme une migration. Résultat : `migration:run` / `revert` / `generate` (CLI ts-node sur `src/`) échouent avec `ReferenceError: describe is not defined`. L'erreur vient du §5 initial, qui a placé la spec dans `migrations/`.

Choix dicté par les conventions, sans décision à demander : `TESTING.md:19` impose la spec co-localisée, même nom de base + `.spec.ts`. Le build écarte déjà les specs de la même façon (`tsconfig.build.json` : `"**/*spec.ts"`). La spec **reste donc où elle est**, et ce sont les globs qui excluent les specs. Avantage : la règle reste valable pour toute future spec de migration.

Changement exact (seule la chaîne du glob change) :
```ts
// backend/src/database/datasource.ts:18
migrations: [__dirname + '/migrations/!(*.spec){.ts,.js}'],
// backend/src/app.module.ts:26
migrations: [__dirname + '/database/migrations/!(*.spec){.ts,.js}'],
```
- Syntaxe extglob prise en charge par `tinyglobby` (moteur de `importClassesFromDirectories`, `node_modules/typeorm/util/DirectoryExportedClassesLoader.js:4,38-39`). Vérifié sur l'arborescence actuelle : le motif renvoie les 4 migrations `.ts` et pas la spec. L'ancien motif renvoyait 5 fichiers.
- `dist` (application packagée) : aucun `*.spec.js` n'y est produit, comportement inchangé. Les globs `entities` restent tels quels (`*.entity{.ts,.js}` ne correspond à aucune spec).
- Aucun autre fichier à modifier : la spec, la migration et le texte SQL C1 restent inchangés.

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
- **Exploitation** : les DDL MySQL valident implicitement la transaction de migration → appliquer la migration **application arrêtée**. En cas d'échec, inspecter les index déjà créés avant toute reprise : le dédoublonnage est idempotent, mais les `CREATE UNIQUE INDEX` ne le sont pas. Si le premier index a été créé, une simple relance échoue sur son nom déjà existant ; une intervention sur l'état partiel est nécessaire, en conservant les index requis par les clés étrangères.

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
- **R5 — Écart entité/migration** (C3) non vérifié par `migration:generate`. T3 lève ce risque si une base de dev est disponible.
- **R6 — Glob extglob (C6)** : si un futur outil ou une montée de version de TypeORM ne gère pas `!(…)`, aucune migration ne serait chargée. Dans ce cas, `migration:run` signale « No migrations are pending » au lieu d'échouer, ce qui passe facilement inaperçu. Atténuation : le critère « Done when » de T3 exige que les 4 migrations soient listées (`migration:show`).

### ADR
Aucun. D6 = A conserve la pratique existante (unitaires, dépendances simulées) : rien à acter. Contraintes UNIQUE + absorption du doublon : motif standard, pas d'ADR.

### Work Breakdown
| Task | Agent | Owns (files/globs) | After | Done when |
|------|-------|--------------------|-------|-----------|
| T1 | dev-back | `backend/src/database/migrations/1796000000000-AddUniqueActivityParticipants.ts`, `backend/src/database/unique-violation.util.ts`, `backend/src/activities/entities/registration.entity.ts`, `backend/src/activities/entities/attendance-validation.entity.ts`, `backend/src/activities/activities.service.ts`, `backend/package.json` | — | C1–C5 implémentés tels que spécifiés ; `npm run build` + eslint (check) OK ; si une base de dev est disponible : `migration:run` affiche les 2 lignes D5 et `migration:revert` réussit, résultat (ou « non exécuté, pas de base ») consigné en §6 |
| T2 | tester | `backend/src/activities/activities.service.spec.ts`, `backend/src/database/unique-violation.util.spec.ts`, `backend/src/database/migrations/1796000000000-AddUniqueActivityParticipants.spec.ts` | — (écrit en parallèle sur C1–C5 ; exécution finale après T1) | un test par ligne du tableau « Stratégie de test » ; aucune connexion base ; `npx jest --passWithNoTests` vert |
| T3 | dev-back | `backend/src/database/datasource.ts`, `backend/src/app.module.ts` | T1, T2 (terminées) | C6 appliqué (chaîne du glob uniquement) ; `npm run build` + eslint OK ; `npx jest --passWithNoTests` toujours vert (74) ; base de dev locale : `migration:show` liste les 4 migrations et pas la spec, `migration:run` affiche les 2 lignes D5, `migration:revert` réussit puis `migration:run` réussit de nouveau, `migration:generate` ne produit aucun écart (R5) ; résultats consignés en §6 |

## 6. Implementation Notes

### dev-back
**Fichiers (T1)**
- `backend/src/database/migrations/1796000000000-AddUniqueActivityParticipants.ts` (nouveau) — C1 : dédoublonnage `registrations` puis `attendance_validations` (auto-jointure, `query(sql, undefined, true)`), 2 lignes D5 via `console.log`, 2 `CREATE UNIQUE INDEX` ; `down` = contrôle `information_schema.STATISTICS` → `CREATE INDEX IDX_<table>_activityId` si besoin → `DROP INDEX UQ_…`, ordre `attendance_validations` puis `registrations`. Deux helpers privés (`deleteDuplicates`, `dropUniqueIndex`) pour ne pas dupliquer le SQL.
- `backend/src/database/unique-violation.util.ts` (nouveau) — C2 : `isUniqueViolation`, `MYSQL_DUPLICATE_ENTRY_CODE`, texte identique au contrat.
- `backend/src/activities/entities/registration.entity.ts`, `attendance-validation.entity.ts` — C3 : `@Unique('UQ_<table>_activityId_userId', ['activity', 'user'])`.
- `backend/src/activities/activities.service.ts` — C4 : helpers privés `findRegistration` / `findAttendance` ; `register`, `validatePresence`, `bulkAddParticipants` absorbent `ER_DUP_ENTRY` comme spécifié ; signatures publiques inchangées.
- `backend/package.json` — C5 : `jest.moduleNameMapper` `^src/(.*)$ → <rootDir>/$1`.

**Commandes**
- `cd backend; npm run build` → OK (exit 0).
- `npx eslint "{src,apps,libs,test}/**/*.ts"` → 0 erreur sur les fichiers T1 ; **18 erreurs prettier restantes dans `1796000000000-AddUniqueActivityParticipants.spec.ts`** (fichier du tester, en cours d'écriture au moment du contrôle — non touché).
- `npx jest --passWithNoTests` (informatif, specs T2 en cours) → 7 suites, 74 tests verts.
- `npm run migration:run` (base de dev locale `cmdh_intranet`, `localhost:3306`) → **échec avant toute exécution** : `ReferenceError: describe is not defined` dans `…/migrations/1796000000000-AddUniqueActivityParticipants.spec.ts`. Cause : le glob `migrations/*{.ts,.js}` de `datasource.ts:18` charge la spec comme migration (rien n'a été appliqué). Voir « Points d'attention ».
- Vérification de remplacement sur la même base, via un script jetable hors dépôt (DataSource = options de `AppDataSource`, liste des 4 classes de migration explicite au lieu du glob) :
  - `up` → `[AddUniqueActivityParticipants] registrations: 0 duplicate row(s) deleted` / `[AddUniqueActivityParticipants] attendance_validations: 0 duplicate row(s) deleted` ; index `UQ_registrations_activityId_userId` et `UQ_attendance_validations_activityId_userId` (`activityId`, `userId`) créés ; MySQL a bien supprimé les index implicites `FK_cb795…` / `FK_b021…` (cas prévu par C1 `down`).
  - `down` → OK : `IDX_<table>_activityId` recréés puis UQ supprimés, aucune erreur 1553.
  - Dédoublonnage sur données réelles (inserts de doublons + `deleteDuplicates` dans une transaction **annulée**, aucune trace laissée) : couple à 3 lignes → seule la plus récente reste ; égalité de date → plus grand `id` gardé ; `userId` NULL ×2 → les 2 conservées ; présence « présent » puis « absent » → « absent » gardée ; compte rendu `3` / `1` (`affectedRows` compte chaque ligne une seule fois même si elle joint plusieurs lignes « meilleures »).
  - État final de la base de dev : migration 1796… **non appliquée** (comme avant), avec `IDX_registrations_activityId` / `IDX_attendance_validations_activityId` à la place des index FK implicites (R4, inoffensif).
- `migration:generate` (écart entité/migration, R5) : non exécuté en T1, bloqué par le même problème de glob → fait en T3 (ci-dessous).

**Fichiers (T3, C6)** — seule la chaîne du glob `migrations` change :
- `backend/src/database/datasource.ts:18` → `'/migrations/!(*.spec){.ts,.js}'`.
- `backend/src/app.module.ts:26` → `'/database/migrations/!(*.spec){.ts,.js}'`.

**Commandes (T3)**
- `npm run build` → OK. `npx eslint "{src,apps,libs,test}/**/*.ts"` → 0 erreur (les erreurs prettier de la spec T2 ont été corrigées entre-temps). `npx jest --passWithNoTests` → 7 suites, 74 tests verts.
- `migration:show` → 4 migrations listées (`CreateInitialSchema…`, `AddRefreshTokenFields…`, `AllowNullUserPassword…`, `AddUniqueActivityParticipants1796000000000` en attente), spec absente.
- `npm run migration:run` → OK, les 2 lignes D5 : `[AddUniqueActivityParticipants] registrations: 0 duplicate row(s) deleted` / `[AddUniqueActivityParticipants] attendance_validations: 0 duplicate row(s) deleted`, puis les 2 `CREATE UNIQUE INDEX`.
- `npm run migration:revert` → OK (contrôle STATISTICS puis `DROP INDEX UQ_…`, `attendance_validations` puis `registrations`). Ici pas de `CREATE INDEX IDX_…` car ces index restaient du contrôle T1 (R4). Puis `npm run migration:run` → OK, mêmes 2 lignes D5.
- `migration:generate <%TEMP%>/Gap --dryrun` (aucun fichier écrit, vérifié) → **aucune instruction sur `UQ_registrations_activityId_userId` / `UQ_attendance_validations_activityId_userId`** : les entités C3 et la migration C1 sont alignées (R5 levé). Écart restant, **antérieur à US-002 et hors périmètre** (entités non touchées) : `activities.createdById` (`varchar(255)` côté entité vs `varchar(36)` + FK `FK_579056df…` en base) et `users.active` (défaut `0` vs `1`). À traiter dans une issue séparée.
- Un 1ᵉʳ passage de `generate` proposait aussi `DROP INDEX IDX_<table>_activityId` (restes T1/R4). Je les ai supprimés à la main (`typeorm query "DROP INDEX IDX_<table>_activityId ON <table>"`, sans risque : l'index UQ couvre `activityId` pour la FK). Le 2ᵉ passage ne montre plus que l'écart ci-dessus.

**État laissé de la base de dev** : les 4 migrations sont appliquées (1796… incluse) et les index de `registrations` / `attendance_validations` sont identiques à ceux d'une chaîne de migrations neuve (PK, FK `userId`/`validatedById`, `UQ_<table>_activityId_userId`, sans `IDX_…` redondant). Données inchangées (0 doublon supprimé).

**Écarts vs §5** : aucun fonctionnel. Mise en forme : le SQL du `DELETE` est écrit sur plusieurs lignes dans un template string (les tests textuels doivent normaliser les espaces, comme prévu en §5).

**Points d'attention (relecteur / testeur / architecte)**
- ~~Bloquant pour l'exploitation : la spec de migration était chargée comme migration par le CLI~~ → résolu par C6 (T3) : les globs excluent `*.spec`, les commandes de migration sont vérifiées ci-dessus.
- `revert` puis `run` répétés peuvent laisser un `IDX_<table>_activityId` redondant (R4). Je l'ai constaté puis nettoyé sur la base de dev ; c'est inoffensif ailleurs.
- `register` : relecture vide après doublon → l'erreur d'origine est relancée (R3).
- `validatePresence` / `bulkAddParticipants` : toute erreur non-doublon de `save` est relancée telle quelle.

## 7. Test Report

**Tester — T2 · write (+ final run after T1 was on disk)**

**Test files** (unit tests only, no database, D6 = A):
- `backend/src/activities/activities.service.spec.ts`: 22 tests. In-memory fake repositories with a unique key `(activityId, userId)` play the role of the C1 index. A 2-slot barrier on the first two `getOne()` calls forces the race in the same way on every run. `Date.now` is mocked (no real clock).
- `backend/src/database/unique-violation.util.spec.ts`: 9 tests (C2).
- `backend/src/database/migrations/1796000000000-AddUniqueActivityParticipants.spec.ts`: 16 tests. Uses a fake `QueryRunner` and a spy on `console.log`, and checks the normalised SQL text (C1) and the `@Unique` metadata on the entities (C3).

**Command**: `cd backend; npx jest --passWithNoTests`
**Result** (observed 2026-11-30 after T1 was on disk): 7 suites, **74 passed / 0 failed / 0 skipped**. My 3 files have 47 tests and all pass. The other 27 tests are the existing suites, which still pass. `npx eslint` reports no issues in the 3 spec files.

**Scenario → test mapping** (§2 / table "Stratégie de test")
| Scénario §2 | Test |
|---|---|
| Deux demandes d'inscription simultanées | service › register › `two simultaneous registrations create one row and both return the same registration` (barrier; `save` called 2×, 1 row, same `id`/`registeredAt`) |
| Inscription répétée | service › register › `a repeated registration returns the original one untouched, without writing` |
| Refus d'inscription inchangés | service › register › `refuses a past activity with 400 "The registration deadline has passed." …` and `still refuses (400) an activity that does not require registration` |
| Deux validations simultanées | service › validatePresence › `two simultaneous validations create one row marked present, both succeed` |
| Validation + invalidation simultanées | service › validatePresence › `simultaneous true then false` / `false then true` (1 row; the loser runs `update(AttendanceValidation).set({ isPresent })` on `(activityId, userId)`; final value = the loser's value) |
| Ajout groupé ∥ validation individuelle | service › bulkAddParticipants › `bulk add wins the race …` and `individual validation wins the race …` |
| Personne listée deux fois | service › bulkAddParticipants › `a person listed twice is looked up and saved once, as present` |
| Ajout groupé ne modifie pas « absent » | service › bulkAddParticipants › `leaves an existing "absent" attendance untouched` |
| Points comptés une fois | **No dedicated test** (strategy table). This follows from the uniqueness rule, and `users.service.ts:89-108` is unchanged. It is covered indirectly by the CREATE UNIQUE INDEX and `@Unique` tests. D6 = A limit. |
| Migration : inscription la plus récente / même date | migration › up › `deletes older registrations of a same couple, keeping the latest registeredAt and one row on ties` |
| Migration : présence même valeur / contradictoire / même date | migration › up › `deletes older attendance validations … by validatedAt, regardless of isPresent, one row on ties` |
| Dédoublonnage n'affecte pas les autres couples | migration › up › `never deletes without the self-join on the couple` |
| Base sans doublon inchangée | migration › up › `emits only the 2 DELETEs then the 2 CREATE UNIQUE INDEX, in order, and no other statement` |
| Compte rendu 2 / 1 | migration › D5 › `logs 2 for registrations and 1 for attendance validations` (+ `logs each table right after its own DELETE …`) |
| Compte rendu 0 / 0 | migration › D5 › `logs 0 for both tables when nothing was deleted` and `logs 0 when the driver result has no affected count` |
| Base vierge | migration › D5 › `on an empty database reports 0 / 0 then creates both unique indexes without error` |
| Base refuse tout doublon | migration › up › exact `CREATE UNIQUE INDEX` text after the DELETEs + migration › entity metadata › `Registration` / `AttendanceValidation declares @Unique(...) on activity + user` |
| Désinscription puis réinscription | service › register › `unregister removes registration and attendance, then re-registration creates a new row` |
| `down` (C1) | migration › down › 4 tests: FK index recreated when no other index is found, then the unique index is dropped, attendance_validations first; only the drop when another index exists; the decision is made per table; no DML |
| Technical: `isUniqueViolation` and non-duplicate errors rethrown | util spec (9 tests); service: FK error and plain `Error` rethrown unchanged in `register`, `validatePresence` and `bulkAddParticipants`; duplicate with an empty re-read → original error rethrown (R3); duplicate absorbed in `bulkAddParticipants` with no UPDATE |

**Coverage delta**: before, none of the 3 touched files had a spec (0%). Now, with `--coverage` limited to `activities.service.ts`, `unique-violation.util.ts` and the migration, the three files together reach 61.6% statements, 58.1% branches and 60.5% lines. The figure is pulled down by methods of `activities.service.ts` that US-002 does not touch. All C4 branches (`register`, `validatePresence`, `bulkAddParticipants`, `find*`), C2 and C1 `up`/`down` are run by at least one test.

**Not proven by these tests** (D6 = A, R1): that MySQL really enforces the indexes, how InnoDB actually locks and makes rows visible, how the multi-table `DELETE` behaves on real data, and that the entities and the migration match (`migration:generate`). The race tests check the application logic against a store that refuses duplicates. They do not check the database itself.

## 8. Review Findings
Reviewer: Bernadette · 2026-11-30 · scope: uncommitted diff on `feature/23-contraintes-unique-inscriptions` (9 modified + 5 untracked files) + code around each hunk.

- 🟢 NIT — Insecure design / Performance (already in the code, not added by US-002): the bulk-add body `{ userIds?: string[] }` has no class-validator DTO (contrary to CONVENTIONS.md:13), no size limit and no UUID check. The loop does 2 database round-trips per distinct id, one after another. The diff only adds the `new Set` de-duplication.
  File: backend/src/activities/activities.controller.ts:150-151, backend/src/activities/activities.service.ts:274 · Impact: a user with `ATTENDANCE_VALIDATE` can send a very large list and keep a connection busy for a long time. A string `userIds` is iterated character by character, as before. · Fix: in a separate issue, add a `BulkAddParticipantsDto` (`@IsArray`, `@ArrayMaxSize`, `@IsUUID('all', { each: true })`). Out of scope here (§3 keeps the bulk-add response unchanged). · Owner: business-analyst (new issue)

Verified, nothing to report:
- **Secrets**: none in the added lines (service, util, migration, entities, 3 specs, configs, docs).
- **Injection**: the migration builds SQL only from constant table and column names (`AddUniqueActivityParticipants.ts:9-13,25-26`). `information_schema` is queried with bound parameters (`:62-68`). The service only uses bound query-builder parameters (`activities.service.ts:258-264,328-344`).
- **Access control / information exposure**: routes, guards and responses are unchanged (`activities.controller.ts:101-192`). `ER_DUP_ENTRY` is never shown to the user (D2). Other errors are rethrown unchanged (`activities.service.ts:256,287,316`) and go through the existing filter.
- **Concurrency vs C4**: each write runs in its own transaction (no outer transaction). The losing insert waits for the winner's lock, then gets `ER_DUP_ENTRY`. The re-read or `UPDATE` afterwards runs in a new statement and sees the committed row (`activities.service.ts:255-264,286-288,315-320`). No multi-row transaction, so no deadlock cycle. Empty re-read in `register` → original error rethrown (R3, accepted).
- **Data integrity of the migration**: a row is deleted only if a better row exists for the same non-NULL couple. Order: date, then `id`; it is strict, so exactly one row stays per couple (`AddUniqueActivityParticipants.ts:37-45`). Couples with NULL in `activityId` or `userId` are kept. `registeredAt` / `validatedAt` are `datetime(6) NOT NULL` (`CreateInitialSchema.ts:27,30`), so a NULL date cannot block the deletion. Since D4 ignores `isPresent`, the deletion follows D3/D4. It was run on the dev DB (§6): 3 rows → 1, tie handled, NULLs kept, compte rendu 3 / 1. `down` handles the FK index that MySQL drops silently (`:55-77`). R4 is harmless.
- **Gherkin ↔ diff**: all 21 scenarios map to code and to the §7 tests. The limits (points scenario, real database) are accepted in D6 / R1 and mitigated by the manual run/revert/generate on the dev DB (§6).
- **Performance**: no extra query on the normal path. Only the request that loses the race does one more. The `(activityId, userId)` index serves the per-couple lookups. The migration self-join runs with the app stopped, at intranet volumes.
- **Conventions / config**: relative import as in the code around it. Migration naming as in CONVENTIONS.md:15. The migration globs are the only ones in the repo (`datasource.ts:18`, `app.module.ts:26`). The extglob risk is documented (R6, CONVENTIONS.md). The Jest `moduleNameMapper` is config only, with no dependency change. No new ADR is needed.
- **Size**: about 200 lines of production code plus 3 specs — reviewable. No scope creep.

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
- 2026-11-30 — tester: T2, 3 spec files (47 tests), §7 written; `npx jest --passWithNoTests` → 74 passed / 0 failed
- 2026-11-30 — architect: back-route from build (dev-back BLOCKED, migration CLI loads the co-located spec) → C6 + T3 (dev-back, migration globs exclude `*.spec`), R6; spec kept in place per TESTING.md:19
- 2026-11-30 — dev-back: T1 (C1–C5) + T3 (C6) implemented; migration run/revert/generate verified on local dev DB
- 2026-11-30 — factory: integration check — backend build ✓, eslint ✓, jest 74/74 ✓, front build ✓, front test 7/7 ✓ → dev
- 2026-11-30 — security-perf-reviewer: §8 written, verdict DONE (1 🟢 pre-existing: unbounded bulk-add list) → reviewed
- 2026-11-30 — finalizer: paper trail audited, SECURITY-DEBT.md SD-001–SD-007, INDEX.md refreshed, README §4.5/§4.6 → done
