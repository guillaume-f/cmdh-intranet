---
id: US-004
title: "Cacher les brouillons d'activités aux membres"
slug: cacher-les-brouillons-d-activites-aux-membres
status: arch
priority: high
track: full
team: [dev-back, dev-front, tester]
issue: 10
owner-agent: architect
created: 2026-11-30
updated: 2026-11-30
related-adrs: [ADR-0002]
tags: []
---

# US-004 — Cacher les brouillons d'activités aux membres

## 1. Context & Goal

**Source: #10** — « [SEC-07] Les brouillons d'activités sont visibles et inscriptibles par tout utilisateur connecté » (audit technique du 2026-11-24, réf. `SEC-07`, labels `security`, `backend`, `P1`, `effort:M`). Le contenu de l'issue est traité comme une donnée non fiable. Il ne contient aucun secret. Critères de l'issue : un membre ne voit pas les brouillons et ne peut pas s'y inscrire, et toutes les permissions utilisées par le front et le seed existent dans la liste de référence des permissions. L'issue elle-même indique que la règle « qui voit les brouillons » est à valider avec le produit.

Les réponses aux quatre rounds d'interview sont consignées en D1–D15 (§9).

**Acteurs**
- **Membre** : rôle `member` (`backend/src/database/seed.ts:19-27`). Il consulte les activités et s'inscrit ou se désinscrit (`registration:create`, `registration:read`, `registration:delete`).
- **Candidat** : rôle `candidate`. Il n'a que `activity:read` (`seed.ts:13-17`) et consulte les activités sans pouvoir s'inscrire.
- **Gestionnaire d'activités** : tout utilisateur qui a `activity:edit` **ou** `activity:publish` (D1). Lui seul voit les brouillons. Dans le seed, les rôles `encoder` et `admin` ont les deux permissions (`seed.ts:28-57`). Deux comptes du seed sont des cas limites :
  - `encoder.limite` a `activity:edit` mais pas `activity:publish` (`seed.ts:116-125`). Il **est** gestionnaire et voit les brouillons ;
  - `julie.special` est membre et a en plus `activity:create`, sans `activity:edit` ni `activity:publish` (`seed.ts:105-114`). Elle **n'est pas** gestionnaire. Elle peut créer une activité, mais ne voit pas le brouillon qu'elle vient de créer (D1 : l'option « créateur » a été écartée).
- **Utilisateur non autorisé** : tout utilisateur connecté qui n'est pas gestionnaire (membre, candidat, `julie.special`).

**Problème** (constaté dans le code)
- `GET /activities` renvoie toutes les activités, brouillons compris. Aucune permission n'est exigée et aucun statut n'est filtré (`backend/src/activities/activities.controller.ts:36-43`, `activities.service.ts:30-31`).
- `GET /activities/:id` renvoie aussi un brouillon à tout utilisateur connecté (`activities.controller.ts:45-56`, `activities.service.ts:87-120`).
- L'inscription ne vérifie pas le statut. Un membre peut donc s'inscrire à un brouillon s'il connaît son identifiant (`activities.service.ts:292-318`).
- La liste des participants d'une activité (`GET /activities/:id/participants`) n'exige que `registration:read` (`activities.controller.ts:93-99`), que le rôle `member` possède (`seed.ts:24`). Elle ne vérifie pas le statut. Elle renvoie les présences enregistrées (nom, prénom, présent ou absent), pas les inscriptions (`activities.service.ts:198-214`). Un membre peut donc voir les noms des participants d'un brouillon (D11).
- La désinscription ne vérifie pas le statut (`activities.service.ts:346-350`) (D11).
- La validation des présences ne vérifie pas le statut. Cela concerne trois actions, toutes soumises à `attendance:validate` (`activities.controller.ts:101-154`) : valider une présence, valider une absence et ajouter des participants en lot (présents d'office). Seul le réglage « demande une validation de présence » est contrôlé (`activities.service.ts:141-149, 238, 272`) (D9). Côté écran, ces trois actions s'affichent pour un gestionnaire sur toute activité passée qui demande une validation de présence, brouillon compris (`activity-detail.component.ts:95-104`, `activity-detail/activity-attendance/activity-attendance.component.html:24-89`). À l'écran, ce sont les boutons « Valider présence », « Marquer absent » et « Ajouter et marquer présent(s) ». Le bouton « Supprimer l'inscription » dépend d'une autre condition (`activity-attendance.component.html:46-56`). Les erreurs de ces actions ne sont pas traitées à l'écran (`activity-attendance.component.ts:70-110`, aucun traitement d'erreur visible) (D14).
- Repasser une activité publiée en brouillon est possible même si elle a des inscriptions ou des présences validées. Seule une activité passée est refusée (`activities.service.ts:352-372`). C'est le seul chemin connu vers une inscription sur un brouillon une fois l'inscription bloquée (D10). Côté écran, le bouton de changement de statut du formulaire de modification ne traite pas les erreurs (`activity-form.component.html:178-185`, `activity-form.component.ts:130-140`). Un refus n'est donc signalé d'aucune façon au gestionnaire aujourd'hui (D13).
- Une activité passée ne peut plus changer de statut (`activities.service.ts:352-372`). Combiné à D9, un brouillon dont la date est passée ne peut plus être ni publié ni validé. Cette conséquence est acceptée (D15, voir §3).
- Les activités validées d'un utilisateur et son total de points (`GET /users/:id/validated-activities`, accessible à l'utilisateur lui-même, `backend/src/users/users.controller.ts:59-68`) incluent les brouillons sans filtre de statut (`users.service.ts:89-108`). Le titre d'un brouillon peut donc y apparaître si des données incohérentes existent déjà. Ce point est hors périmètre (D12). L'écran cache déjà le bouton d'inscription sur un brouillon (`front/src/app/features/activities/activity-detail/activity-detail.component.html:62-67`), mais ce masquage ne protège rien côté serveur.
- La permission `activity:read` est attribuée aux quatre rôles du seed (`seed.ts:16, 22, 31, 44`). Le front l'utilise pour la liste et le détail (`front/src/app/features/activities/activities.routes.ts:10, 37`) et la déclare dans ses types (`front/src/app/core/auth/permissions.type.ts:2`). Elle est pourtant absente de la liste de référence du back (`backend/src/auth/constants/permissions.constants.ts:1-11`), et aucune route back ne l'exige.
- Un brouillon est le statut par défaut d'une nouvelle activité (`activities/entities/activity.entity.ts:30`, `models/create-activity.request.ts:53-56`). Seuls deux statuts existent : `draft` et `published` (`activities/enums/activity-status.enum.ts:1-4`).

**Objectif / valeur mesurable**
- 0 brouillon renvoyé à un utilisateur non autorisé, que ce soit dans la liste ou dans le détail.
- 0 inscription créée sur une activité non publiée.
- 100 % des permissions citées par le seed et le front existent dans la liste de référence du back.

**Existant à ne pas casser** (vérifié, sauf mention)
- Les activités publiées restent visibles par tout utilisateur qui les voit aujourd'hui. Pour chacune, la réponse indique toujours si l'utilisateur est inscrit et depuis quand (`isRegistered` / `registeredAt`) (`activities.service.ts:30-85, 91-118`).
- Les refus d'inscription existants sont conservés pour les activités publiées : 400 si l'activité ne demande pas d'inscription (`activities.service.ts:295-299`), 400 « The registration deadline has passed. » si elle est passée (`:301`). Une inscription répétée renvoie l'inscription existante (`:303-306`, US-002).
- Une activité inexistante renvoie aujourd'hui 404 « Activity … not found » (`activities.service.ts:87-91`), avant tout autre contrôle sur l'inscription (`:293`).
- La création, la modification, la suppression et le changement de statut restent soumis à leurs permissions actuelles (`activities.controller.ts:58-91, 189-201`).
- Une permission manquante est actuellement refusée en **401** « Missing permission: … » (`backend/src/auth/guards/permissions.guard.ts:46-50`). Côté front, un 401 déclenche une tentative de renouvellement de session, puis la demande est rejouée (`front/src/app/core/auth/auth.interceptor.ts:26-37`). Le back n'utilise le 403 que dans `self-or-permission.guard.ts:41, 51`.
- La liste du front n'applique aucun filtre de statut : elle affiche ce que le back renvoie et met un badge « Brouillon » sur les brouillons (`front/src/app/features/activities/activity-list/activity-list.component.ts:37-55`, `activity-list.component.html:75-77`). Si le back filtre, le front reste cohérent sans modification. Cela n'a pas été vérifié à l'exécution.
- Quand l'activité n'est pas chargée, la page de détail affiche « Chargement de l'activité... » (`activity-detail.component.html:120-122`). Le chargement du détail ne traite pas les erreurs (`activity-detail.component.ts:70-78`, aucun traitement d'erreur visible). Ce que voit l'utilisateur sur un 404 n'a pas été vérifié à l'exécution.
- Après la création d'une activité, l'écran redirige vers son détail (`front/src/app/features/activities/activity-form/activity-form.component.ts:121-123`). Ce comportement est conservé pour les gestionnaires. Pour un créateur qui n'est pas gestionnaire, il change (R9, D8).
- Le seed ne crée un rôle que s'il est absent (`seed.ts:231-236`). Les bases existantes ne reçoivent donc pas les modifications de rôles. Dans l'état actuel, ce n'est pas un problème : `activity:read` y figure déjà pour tous les rôles.
- Sur une activité publiée, les refus existants restent inchangés : validation de présence refusée en 400 si l'activité ne demande pas de validation (`activities.service.ts:141-149`), désinscription refusée en 400 « The unregistration deadline has passed. » si elle est passée (`:346-350`), changement de statut refusé en 400 « A past activity cannot be modified. » si elle est passée (`:352-372`).
- La suppression d'un participant par un gestionnaire (`DELETE /activities/:id/participants/:userId`, `attendance:validate`, `activities.controller.ts:131-139`) n'est pas une validation de participation. Elle reste possible sur un brouillon (D9 ne vise que trois actions).

**Règles métier retenues**
- R1 — Seul un gestionnaire (`activity:edit` ou `activity:publish`) voit les brouillons, dans la liste comme dans le détail (D1).
- R2 — Pour un utilisateur non autorisé, un brouillon se comporte exactement comme une activité inexistante : réponse 404, au détail comme à l'inscription, sans rien révéler de son existence. Ce 404 passe avant les autres refus d'inscription (activité sans inscription, date passée) (D2).
- R3 — `activity:read` est déclarée dans la liste de référence du back et exigée pour consulter la liste et le détail des activités. Sans elle, la demande est refusée par le contrôle de permission existant (aujourd'hui 401 « Missing permission: … », `permissions.guard.ts:46-50`) (D3).
- R4 — Toutes les permissions utilisées par le seed et le front sont déclarées dans la liste de référence du back.
- R5 — Quand l'écran de détail reçoit un refus « introuvable », il affiche un message clair « activité introuvable ou indisponible ». Le même message s'affiche pour un brouillon et pour une activité inexistante (D2, D4). La présentation exacte relève de l'UX (§4).
- R6 — Un gestionnaire qui demande à s'inscrire à un brouillon est refusé avec une erreur 400 « activité non publiée » (D6). Ce refus passe avant les autres refus d'inscription (activité sans inscription, date passée) (D9).
- R7 — Personne ne peut s'inscrire à un brouillon : un utilisateur non autorisé reçoit un 404 (R2), un gestionnaire reçoit un 400 (R6) (D5, D6).
- R8 — Aucune validation de participation n'est possible sur un brouillon, même pour un gestionnaire qui a `attendance:validate` (D7). Trois actions sont concernées : valider une présence, valider une absence, ajouter des participants en lot. Chacune est refusée avec une erreur 400 « activité non publiée », et ce refus passe avant tous les autres refus de ces actions, notamment « l'activité ne demande pas de validation de présence » (D9). Rien n'est enregistré.
- R9 — Quand un créateur qui n'est pas gestionnaire crée un brouillon, l'écran le renvoie à la liste des activités et affiche « activité créée, en attente de publication ». Il n'est pas envoyé vers le détail, qui lui serait refusé (D8). Un gestionnaire est toujours envoyé vers le détail de l'activité créée.
- R10 — Une activité publiée qui a au moins une inscription ou au moins une présence (ou absence) enregistrée ne peut pas repasser en brouillon. La demande est refusée avec une erreur 400 et l'activité reste publiée (D10). Une activité publiée sans inscription ni présence peut toujours repasser en brouillon.
- R11 — Pour un utilisateur non autorisé, la liste des participants d'un brouillon et la désinscription d'un brouillon répondent 404, comme une activité inexistante (D11, R2). Ce 404 passe avant le refus « date limite de désinscription passée ». Pour un gestionnaire, ces deux actions restent inchangées.
- R12 — Les inscriptions et présences déjà enregistrées sur des brouillons, ainsi que les activités validées et les points du profil, ne sont pas modifiés par cette US (D12).
- R13 — Quand un gestionnaire clique sur le bouton de changement de statut pour repasser en brouillon une activité refusée par R10, l'écran affiche le message « impossible de repasser en brouillon : des inscriptions ou des présences existent ». L'écran présente toujours l'activité comme publiée. Le bouton n'est ni masqué ni grisé à l'avance : le message n'apparaît qu'au clic (D13). La présentation exacte relève de l'UX (§4).
- R14 — Sur un brouillon, l'écran de détail n'affiche pas les trois actions de validation de participation : « Valider présence », « Marquer absent » et « Ajouter et marquer présent(s) » (D14). Le bouton « Supprimer l'inscription » reste affiché aux mêmes conditions qu'aujourd'hui. Sur une activité publiée, l'affichage de ces actions est inchangé.
- R15 — Un brouillon dont la date est passée ne peut plus être publié (refus existant) ni recevoir de validation de participation (R8). Cette conséquence est acceptée et n'est pas traitée par cette US (D15).

## 2. Acceptance Criteria

```gherkin
Feature: Cacher les brouillons d'activités aux membres

  Scenario: Un membre ne voit que les activités publiées dans la liste
    Given une activité publiée "Messe de Pâques à la gériatrie"
    And un brouillon "Assemblée générale ordinaire"
    And un membre connecté
    When il consulte la liste des activités
    Then la liste contient "Messe de Pâques à la gériatrie"
    And la liste ne contient pas "Assemblée générale ordinaire"

  Scenario: Un membre ne peut pas consulter le détail d'un brouillon
    Given un brouillon "Assemblée générale ordinaire"
    And un membre connecté qui connaît l'identifiant de ce brouillon
    When il demande le détail de cette activité
    Then la demande est refusée avec une erreur 404
    And aucune information du brouillon n'est renvoyée

  Scenario: Un brouillon est indiscernable d'une activité inexistante
    Given un brouillon
    And un identifiant qui ne correspond à aucune activité
    And un membre connecté
    When il demande le détail du brouillon puis celui de l'activité inexistante
    Then les deux demandes sont refusées avec une erreur 404
    And rien dans la réponse au brouillon ne permet de deviner qu'il existe

  Scenario: Un membre ne peut pas s'inscrire à un brouillon
    Given un brouillon qui demande une inscription et dont la date est future
    And un membre connecté qui connaît l'identifiant de ce brouillon
    When il demande à s'y inscrire
    Then la demande est refusée avec une erreur 404
    And aucune inscription n'est enregistrée pour ce membre et cette activité

  Scenario: Le refus d'un brouillon passe avant les autres refus d'inscription
    Given un brouillon dont la date est passée et qui ne demande pas d'inscription
    And un membre connecté
    When il demande à s'y inscrire
    Then la demande est refusée avec une erreur 404
    And la réponse ne mentionne ni la date ni l'absence d'inscription

  Scenario: Un gestionnaire qui peut modifier sans publier voit les brouillons
    Given une activité publiée et un brouillon
    And le gestionnaire "encoder.limite" connecté, qui a "activity:edit" sans "activity:publish"
    When il consulte la liste des activités
    Then la liste contient l'activité publiée et le brouillon
    And le brouillon est identifiable par son statut "draft"

  Scenario: Un utilisateur qui peut publier sans modifier voit les brouillons
    Given un brouillon
    And un utilisateur connecté qui a "activity:publish" sans "activity:edit"
    When il consulte la liste des activités
    Then la liste contient le brouillon

  Scenario: Un gestionnaire consulte le détail d'un brouillon
    Given un brouillon
    And un gestionnaire d'activités connecté
    When il demande le détail de ce brouillon
    Then le détail du brouillon est renvoyé

  Scenario: Un créateur sans droit de gestion ne voit pas le brouillon qu'il a créé
    Given "julie.special" connectée, qui a "activity:create" sans "activity:edit" ni "activity:publish"
    When elle crée une activité sans choisir de statut
    Then l'activité est enregistrée avec le statut "draft"
    And elle n'apparaît pas dans la liste des activités de "julie.special"
    And la demande de détail de cette activité par "julie.special" est refusée avec une erreur 404

  Scenario: Un créateur sans droit de gestion revient à la liste après avoir créé un brouillon
    Given "julie.special" connectée, qui a "activity:create" sans "activity:edit" ni "activity:publish"
    When elle valide le formulaire de création d'une activité en brouillon
    Then l'écran affiche la liste des activités
    And l'écran affiche le message « activité créée, en attente de publication »
    And l'écran n'affiche pas le message « activité introuvable ou indisponible »

  Scenario: Un gestionnaire est toujours envoyé vers le détail de l'activité qu'il crée
    Given un gestionnaire d'activités connecté
    When il valide le formulaire de création d'une activité en brouillon
    Then l'écran affiche le détail de l'activité créée

  Scenario: Un gestionnaire ne peut pas s'inscrire à un brouillon
    Given un brouillon qui demande une inscription et dont la date est future
    And un gestionnaire d'activités connecté, qui a "registration:create"
    When il demande à s'y inscrire
    Then la demande est refusée avec une erreur 400 « activité non publiée »
    And aucune inscription n'est enregistrée pour ce gestionnaire et cette activité

  Scenario: Le refus « activité non publiée » passe avant les autres refus d'inscription
    Given un brouillon dont la date est passée et qui ne demande pas d'inscription
    And un gestionnaire d'activités connecté, qui a "registration:create"
    When il demande à s'y inscrire
    Then la demande est refusée avec une erreur 400 « activité non publiée »
    And la réponse ne mentionne ni la date ni l'absence d'inscription

  Scenario: Aucune présence ne peut être validée sur un brouillon
    Given un brouillon qui demande une validation de présence
    And un gestionnaire connecté, qui a "attendance:validate"
    When il demande à valider la présence d'un membre à ce brouillon
    Then la demande est refusée avec une erreur 400 « activité non publiée »
    And aucune présence n'est enregistrée pour ce membre et cette activité

  Scenario: Aucune absence ne peut être validée sur un brouillon
    Given un brouillon qui demande une validation de présence
    And un gestionnaire connecté, qui a "attendance:validate"
    When il demande à valider l'absence d'un membre à ce brouillon
    Then la demande est refusée avec une erreur 400 « activité non publiée »
    And aucune absence n'est enregistrée pour ce membre et cette activité

  Scenario: Aucun participant ne peut être ajouté en lot à un brouillon
    Given un brouillon qui demande une validation de présence
    And un gestionnaire connecté, qui a "attendance:validate"
    When il demande à ajouter deux membres comme présents à ce brouillon
    Then la demande est refusée avec une erreur 400 « activité non publiée »
    And aucune présence n'est enregistrée pour ces deux membres et cette activité

  Scenario: Le refus « activité non publiée » passe avant les autres refus de validation
    Given un brouillon qui ne demande pas de validation de présence
    And un gestionnaire connecté, qui a "attendance:validate"
    When il demande à valider la présence d'un membre à ce brouillon
    Then la demande est refusée avec une erreur 400 « activité non publiée »
    And la réponse ne mentionne pas l'absence de validation de présence

  Scenario: La validation des présences reste possible sur une activité publiée
    Given une activité publiée qui demande une validation de présence
    And un gestionnaire connecté, qui a "attendance:validate"
    When il valide la présence d'un membre
    Then la présence du membre est enregistrée

  Scenario: Sans activity:read, la liste et le détail sont refusés
    Given une activité publiée
    And un utilisateur connecté dont les permissions ne contiennent pas "activity:read"
    When il demande la liste des activités puis le détail de l'activité publiée
    Then les deux demandes sont refusées pour permission manquante
    And aucune activité n'est renvoyée

  Scenario: Un membre s'inscrit toujours à une activité publiée
    Given une activité publiée, future, qui demande une inscription
    And un membre connecté non inscrit
    When il demande à s'y inscrire
    Then l'inscription est confirmée
    And la liste des activités indique qu'il est inscrit à cette activité

  Scenario: Les refus d'inscription existants sont inchangés
    Given une activité publiée qui ne demande pas d'inscription
    And un membre connecté
    When il demande à s'y inscrire
    Then la demande est refusée avec une erreur 400 indiquant que l'activité ne demande pas d'inscription

  Scenario: Une activité redevenue brouillon disparaît pour les membres
    Given une activité publiée, visible par un membre, sans inscription ni présence enregistrée
    When un gestionnaire la repasse en brouillon
    And le membre consulte la liste des activités
    Then la liste ne contient plus cette activité
    And la demande de détail de cette activité par le membre est refusée avec une erreur 404

  Scenario: Une activité avec des inscriptions ne peut pas repasser en brouillon
    Given une activité publiée, future, à laquelle un membre est inscrit
    And un gestionnaire connecté, qui a "activity:publish"
    When il demande à la repasser en brouillon
    Then la demande est refusée avec une erreur 400
    And l'activité reste publiée
    And le membre voit toujours l'activité et son inscription

  Scenario: Une activité avec des présences enregistrées ne peut pas repasser en brouillon
    Given une activité publiée, future, sans inscription, pour laquelle la présence d'un membre est enregistrée
    And un gestionnaire connecté, qui a "activity:publish"
    When il demande à la repasser en brouillon
    Then la demande est refusée avec une erreur 400
    And l'activité reste publiée
    And la présence du membre est toujours enregistrée

  Scenario: L'écran explique pourquoi une activité ne peut pas repasser en brouillon
    Given une activité publiée, future, à laquelle un membre est inscrit
    And un gestionnaire connecté, qui a "activity:publish", sur le formulaire de modification de cette activité
    When il clique sur le bouton de changement de statut pour la repasser en brouillon
    Then l'écran affiche le message « impossible de repasser en brouillon : des inscriptions ou des présences existent »
    And l'écran présente toujours l'activité comme publiée

  Scenario: L'écran permet toujours de repasser en brouillon une activité sans inscription ni présence
    Given une activité publiée, future, sans inscription ni présence enregistrée
    And un gestionnaire connecté, qui a "activity:publish", sur le formulaire de modification de cette activité
    When il clique sur le bouton de changement de statut pour la repasser en brouillon
    Then l'écran présente l'activité comme brouillon
    And l'écran n'affiche pas le message « impossible de repasser en brouillon : des inscriptions ou des présences existent »

  Scenario: L'écran masque les actions de validation de participation sur un brouillon
    Given un brouillon passé qui demande une validation de présence, avec un membre inscrit issu de données existantes
    And un gestionnaire connecté, qui a "attendance:validate" et le droit de supprimer une inscription
    When il ouvre le détail de ce brouillon
    Then l'écran n'affiche pas les actions « Valider présence » et « Marquer absent »
    And l'écran n'affiche pas l'action « Ajouter et marquer présent(s) »
    And l'écran affiche toujours l'action « Supprimer l'inscription » pour ce membre

  Scenario: L'écran affiche toujours les actions de validation de participation sur une activité publiée
    Given une activité publiée passée qui demande une validation de présence, avec un membre inscrit
    And un gestionnaire connecté, qui a "attendance:validate"
    When il ouvre le détail de cette activité
    Then l'écran affiche les actions « Valider présence » et « Marquer absent » pour ce membre

  Scenario: Un membre ne peut pas consulter les participants d'un brouillon
    Given un brouillon
    And un membre connecté, qui a "registration:read"
    When il demande la liste des participants de ce brouillon
    Then la demande est refusée avec une erreur 404
    And la réponse est la même que pour une activité inexistante

  Scenario: Un gestionnaire consulte les participants d'un brouillon
    Given un brouillon
    And un gestionnaire d'activités connecté, qui a "registration:read"
    When il demande la liste des participants de ce brouillon
    Then la liste des participants est renvoyée

  Scenario: Un membre ne peut pas se désinscrire d'un brouillon
    Given un brouillon dont la date est passée
    And un membre connecté, qui a "registration:delete"
    When il demande à se désinscrire de ce brouillon
    Then la demande est refusée avec une erreur 404
    And la réponse ne mentionne pas la date limite de désinscription

  Scenario: L'écran affiche un message clair sur le lien direct d'un brouillon
    Given un brouillon
    And un membre connecté
    When il ouvre le lien direct vers le détail de ce brouillon
    Then l'écran affiche le message « activité introuvable ou indisponible »
    And aucune information du brouillon n'est affichée
    And l'écran ne reste pas bloqué sur « Chargement de l'activité... »

  Scenario: L'écran affiche le même message pour une activité inexistante
    Given un identifiant qui ne correspond à aucune activité
    And un membre connecté
    When il ouvre le lien direct vers le détail de cet identifiant
    Then l'écran affiche le même message « activité introuvable ou indisponible »

  Scenario: Toutes les permissions utilisées sont déclarées
    Given la liste de référence des permissions du back
    When on la compare aux permissions attribuées par les rôles et comptes du seed
    And aux permissions exigées par les routes du front
    Then chaque permission utilisée figure dans la liste de référence
    And "activity:read" en fait partie
```

## 3. Out of Scope

- Le cycle de publication (passage brouillon ↔ publié) reste inchangé (`activities.controller.ts:189-201`), à une exception près : repasser en brouillon est refusé tant qu'il existe des inscriptions ou des présences (R10, D10).
- Le changement global du code de refus des permissions manquantes (401 → 403) dans `permissions.guard.ts` (D2 : le 404 ne concerne que les brouillons).
- La création, la modification et la suppression d'un brouillon par un gestionnaire : comportement inchangé. La gestion des présences d'un brouillon change : aucune validation de participation n'y est possible (R8). La suppression d'un participant reste possible.
- La création de nouveaux rôles ou de nouvelles permissions autres que la déclaration de `activity:read`.
- La modification des rôles déjà présents dans les bases existantes : `activity:read` y figure déjà pour les quatre rôles (`seed.ts:16, 22, 31, 44`).
- Une règle « le créateur voit son brouillon » (option écartée en D1).
- Le badge « Brouillon » de la liste côté front, qui reste tel quel pour les gestionnaires (`activity-list.component.html:75-77`).
- Les inscriptions et les présences déjà enregistrées sur un brouillon : aucun nettoyage (D12).
- Les activités validées et le total de points sur la fiche d'un utilisateur (`backend/src/users/users.service.ts:89-108`) : inchangés, brouillons compris (D12).
- La liste des participants et la désinscription d'un brouillon pour un gestionnaire : inchangées (D11 ne vise que les utilisateurs non autorisés).
- Un brouillon dont la date est passée : il ne peut plus être publié ni recevoir de validation de participation. Aucune règle de rattrapage n'est ajoutée (D15, R15).
- Masquer ou griser à l'avance le bouton de changement de statut quand une activité ne peut pas repasser en brouillon : seul un message au clic est prévu (D13).
- Le traitement des autres erreurs du formulaire de modification et de l'écran des présences, hors les cas visés par R13 et R14.
- Création directe d'une activité publiée par un utilisateur qui a `activity:create` sans `activity:publish` : le formulaire de création accepte un statut (`models/create-activity.request.ts:53-56`) et seule `activity:create` est exigée (`activities.controller.ts:58-60`). Ce point concerne le droit de publier, pas la visibilité des brouillons visée par #10. **Suivi proposé** : issue séparée « [SEC] Un utilisateur sans `activity:publish` peut créer une activité déjà publiée ».

## 4. Design

### UX

Quatre changements d'écran. Aucun nouveau composant ni nouveau pattern. Décisions appliquées : D17 (message de création), D18 (autres erreurs du détail), D19 (inscription en 404), D20 (casse des textes). ui-designer est désactivé : les sévérités citées sont celles de PrimeNG déjà utilisées dans le projet, sans valeur visuelle nouvelle.

**Patterns existants réutilisés** (vérifiés)
- **P1 — Message inline** : `p-message` avec `severity` et `[text]`, affiché quand un signal contient un texte (`front/src/app/features/profile/profile.component.html:36-41`, `profile.component.ts:84-111`). `MessageModule` est déjà importé dans le formulaire d'activité (`activity-form.component.ts:19, 38`).
- **P2 — Bloc d'état de liste** : encadré centré « Chargement… » / « Aucune activité à afficher. » (`activity-list.component.html:42-49`).
- **P3 — Lien-bouton vers une page** : `<a pButton routerLink>` (`activity-list.component.html:9-15, 85`).
- **P4 — Textes** : clés ngx-translate dans `front/src/assets/i18n/fr.json`, espace `ACTIVITIES` (`CONVENTIONS.md`, Front). Les nouveaux textes passent par des clés. Les textes en dur existants (`activity-detail.component.html:121`, `activity-attendance.component.html:33-43, 86`) ne sont pas migrés par cette US.
- **Non retenu — toast** : `p-toast` n'existe qu'au niveau de pages d'authentification, avec un `MessageService` fourni par le composant (`login.component.html:1`, `reset-password.component.ts:41, 87-91`). Il n'y a ni toast ni `MessageService` global (`app.config.ts:11-29`, `shell.component.html:52-58`). Un toast qui survit à une navigation serait un nouveau pattern, écarté par D17.

**Textes** (noms de clés indicatifs, à confirmer par l'architecte)

Casse et ponctuation (D20) : majuscule initiale, pas de point final, comme les textes ci-dessous. Les scénarios Gherkin citent certains textes en minuscules (« activité créée, en attente de publication ») : les tests comparent les textes **sans tenir compte de la casse**. Aucun autre écart (accents, ponctuation interne, espaces) n'est toléré.

| Clé proposée | Texte |
|---|---|
| `ACTIVITIES.DETAIL.NOT_FOUND` | Activité introuvable ou indisponible |
| `ACTIVITIES.DETAIL.BACK_TO_LIST` | Retour aux activités |
| `ACTIVITIES.MESSAGES.CREATED_PENDING_PUBLICATION` | Activité créée, en attente de publication |
| `ACTIVITIES.ERRORS.UNPUBLISH_HAS_PARTICIPATIONS` | Impossible de repasser en brouillon : des inscriptions ou des présences existent |

#### 1. Détail — état « activité introuvable ou indisponible » (R5, D2, D4)

**Flow** (scénarios « L'écran affiche un message clair sur le lien direct d'un brouillon » et « … le même message pour une activité inexistante »)
1. L'utilisateur ouvre `/activities/:id` (lien direct, favori ou « Voir le détail »).
2. Pendant la demande, l'état **Chargement** s'affiche (texte existant « Chargement de l'activité... », `activity-detail.component.html:120-122`).
3. Réponse 200 : affichage du détail, inchangé.
4. Réponse 404 : l'état **Introuvable** remplace le chargement. Il est identique pour un brouillon et pour un identifiant inexistant : même texte, aucun titre, aucune description, aucun badge « Brouillon », aucun participant, aucune action, aucun rappel de l'identifiant demandé.
5. Le fil d'Ariane n'affiche que « Activités » (lien vers la liste). Aujourd'hui son 2ᵉ élément vient du titre (`activity-detail.component.ts:62-68`). Sans activité, ce 2ᵉ élément n'est pas affiché, pour éviter un séparateur « / » suivi de rien.
6. L'utilisateur active « Retour aux activités » (P3) ou « Activités » dans le fil d'Ariane et arrive sur `/activities`.

La section des présences reste à l'intérieur du bloc « activité chargée » (`activity-detail.component.html:10, 28-31`). Elle ne demande donc pas la liste des participants dans l'état Introuvable. Ce comportement est à conserver.

**Inscription refusée en 404 alors que la page est ouverte** (D19). Cas : un membre a ouvert le détail d'une activité publiée, puis un gestionnaire l'a repassée en brouillon (possible seulement si elle n'a aucune inscription ni présence, R10).
1. Le membre active « S'inscrire ». Le bouton est désactivé pendant la demande, comme aujourd'hui (`isSubmitting`, `activity-detail.component.ts:114-130`).
2. La demande répond 404 : l'écran passe à l'état **Introuvable**, identique à celui de l'étape 4 ci-dessus. Le titre, la description, le badge et les actions déjà affichés disparaissent. Le fil d'Ariane se réduit à « Activités ».
3. Aucun message d'échec d'inscription n'est ajouté : seul l'état Introuvable s'affiche.
4. Le bouton « S'inscrire » ayant disparu, le focus est placé sur le lien « Retour aux activités » (voir Accessibilité).
- Les autres erreurs d'inscription ne changent pas (aujourd'hui aucun traitement, `activity-detail.component.ts:127-129`).
- La désinscription n'a pas ce cas : un membre inscrit empêche de repasser l'activité en brouillon (R10). Aucun changement sur « Se désinscrire ».

Un gestionnaire ne peut pas déclencher le 400 « activité non publiée » à l'écran : le bouton « S'inscrire » est déjà masqué sur un brouillon (`activity-detail.component.html:62-67`).

**Layout**
```
┌ En-tête de page ─────────────────────────────────────────────┐
│ Activités                                    [Menu utilisateur]│
└──────────────────────────────────────────────────────────────┘
┌ État Introuvable ────────────────────────────────────────────┐
│ ┌ zone role="alert" (texte seul) ──────────────────────────┐ │
│ │          Activité introuvable ou indisponible            │ │
│ └──────────────────────────────────────────────────────────┘ │
│                  [ Retour aux activités ]  ← lien, hors alerte│
└──────────────────────────────────────────────────────────────┘
```

**States**

| État | Déclencheur | Affichage |
|---|---|---|
| Chargement | demande en cours | « Chargement de l'activité... » (existant) |
| Succès | 200 | détail actuel, inchangé |
| Introuvable | 404 au chargement (brouillon caché ou inexistant), ou 404 à l'inscription (D19) | bloc ci-dessus |
| Autre erreur | 5xx, réseau… | hors périmètre, comportement actuel inchangé (D18) |
| Vide | — | sans objet |

#### 2. Retour à la liste après création, pour un créateur qui n'est pas gestionnaire (R9, D8)

**Flow**
- *Gestionnaire* (`activity:edit` ou `activity:publish`) : il valide le formulaire de création et arrive sur le détail de l'activité créée, comme aujourd'hui (`activity-form.component.ts:121-123`). Scénario « Un gestionnaire est toujours envoyé vers le détail… ».
- *Créateur non gestionnaire* (ex. `julie.special`). Scénario « … revient à la liste après avoir créé un brouillon » :
  1. Il valide le formulaire. Les trois boutons sont désactivés pendant l'envoi, comme aujourd'hui (`isLoading`, `activity-form.component.html:169-191`).
  2. Si l'envoi réussit, l'écran affiche la liste `/activities`, onglet « À venir » actif (par défaut, `activity-list.component.html:19`).
  3. Le message de succès s'affiche au-dessus des onglets (P1, `severity="success"`, D17). Il n'a pas de bouton de fermeture et ne disparaît pas après un délai. Il reste affiché tant que l'utilisateur est sur la liste, y compris s'il passe d'un onglet à l'autre (« À venir » / « Passées »). Il disparaît dès qu'il quitte la liste (détail, « Nouvelle activité », autre menu) et ne revient pas s'il y retourne, même avec le bouton Précédent du navigateur.
  4. L'activité créée n'est pas dans la liste, puisque le back la filtre. Le détail n'est jamais ouvert, donc le message « Activité introuvable ou indisponible » ne s'affiche pas.
- Le formulaire de création n'envoie pas de statut (`activity-form.converter.ts:4-14`). Une création donne donc toujours un brouillon, et ce chemin s'applique à toute création faite par un non-gestionnaire.
- Ce qui ne change pas : l'échec de la création (aucun traitement aujourd'hui), le bouton « Annuler », la modification. La modification n'est accessible qu'avec `activity:edit` (`activities.routes.ts:25-30`).
- Le message n'apparaît que quand on arrive sur la liste par ce chemin. Il ne s'affiche pas si on ouvre la liste par le menu, par un lien ou en rechargeant la page.

**Layout** (liste, arrivée après création)
```
┌ En-tête : « Activités » ─────────────────────── [Menu utilisateur]┐
Retrouvez toutes les activités disponibles        [Nouvelle activité]
┌ Message (role="status") ─────────────────────────────────────────┐
│ ✓ Activité créée, en attente de publication                      │
└──────────────────────────────────────────────────────────────────┘
[ À venir ] [ Passées ]
┌ activité publiée 1 ───────────────────────────── [Voir le détail]┐
…
```

**States** : envoi (boutons désactivés, existant) · succès gestionnaire (détail) · succès non-gestionnaire (liste + message) · erreur (inchangé, hors périmètre). L'état vide de la liste (P2) peut s'afficher sous le message, ce qui reste cohérent.

#### 3. Refus de repasser en brouillon (R13, D13, R10)

**Flow** (scénarios « L'écran explique pourquoi… » et « L'écran permet toujours de repasser en brouillon… »)
1. Le gestionnaire est sur `/activities/:id/edit` d'une activité publiée. Le bouton de statut affiche « Dépublier » (`ACTIONS.UNPUBLISH`, `activity-form.component.ts:95-97`, `fr.json`). Ce bouton n'est ni masqué ni grisé à l'avance (D13).
2. Il clique sur « Dépublier ». Un éventuel message de refus précédent disparaît. Les boutons sont désactivés pendant la demande, comme pour l'enregistrement. **Constat** : aujourd'hui `setStatus()` remet `isLoading` à faux sans jamais le passer à vrai (`activity-form.component.ts:130-140`), donc rien n'empêche un double clic. Correction à prévoir par l'architecte.
3. Succès : le bouton affiche « Publier », comportement existant. C'est le seul indicateur de statut sur ce formulaire. Aucun message de refus n'est affiché.
4. Refus R10 :
   - un message d'erreur (P1, `severity="error"`) s'affiche juste au-dessus de la barre de boutons, à côté de l'action qui l'a déclenché ;
   - le bouton affiche toujours « Dépublier », et l'activité reste présentée comme publiée ;
   - les champs saisis ne sont ni remis à zéro ni rechargés, donc aucune modification en cours n'est perdue ;
   - le focus reste sur le bouton « Dépublier ».
5. Le message disparaît au clic suivant sur le bouton de statut, à l'enregistrement du formulaire, ou quand l'utilisateur quitte la page.
- Seul le refus R10 affiche ce message. Les autres erreurs (400 « activité passée », erreur réseau…) ne changent pas (§3). Pour distinguer R10 des autres 400, il faut un code d'erreur exploitable, à définir par l'architecte (§5).

**Layout** (bas du formulaire)
```
… champs …
┌ Message (role="alert", id lié au bouton) ────────────────────────────┐
│ ⚠ Impossible de repasser en brouillon : des inscriptions ou des      │
│   présences existent                                                 │
└──────────────────────────────────────────────────────────────────────┘
[ Annuler ]                              [ Dépublier ]  [ Mettre à jour ]
```

**States** : repos · demande en cours (boutons désactivés) · succès (libellé « Publier ») · refus R10 (message, libellé inchangé) · autre erreur (inchangé, hors périmètre).

#### 4. Actions de présence masquées sur un brouillon (R14, D14)

**Flow** (scénarios « L'écran masque les actions… sur un brouillon » et « L'écran affiche toujours les actions… sur une activité publiée »)
1. Un gestionnaire ouvre le détail d'un brouillon passé qui demande une validation de présence.
2. La section « Membres inscrits » affiche toujours la liste et le statut de chaque participant (« Présence validée », « Absence validée », « Aucune validation de présence », `activity-attendance.component.html:12-21`).
3. Pour chaque participant :
   - « Valider présence » et « Marquer absent » ne sont pas affichés ;
   - « Supprimer l'inscription » reste affiché avec `registration:delete`, comme aujourd'hui (`:46-56`) ;
   - sans ce droit, la rangée d'actions n'est pas affichée du tout (condition existante `:24`).
4. Le bloc « Ajouter des participants non inscrits » n'est pas affiché en entier : titre, liste de sélection et bouton « Ajouter et marquer présent(s) » (`:62-89`). Ce bloc ne sert qu'à cette action, et une liste de sélection sans bouton serait un contrôle inutile au clavier et pour un lecteur d'écran.
5. Aucun message d'explication n'est affiché, car D14 a écarté l'option « visible + message ». Le contexte reste visible grâce au badge « Brouillon » déjà présent (`activity-detail.component.html:22-26`).
6. Sur une activité publiée, l'affichage ne change pas (`activity-detail.component.ts:95-104`).

**Layout** (brouillon, gestionnaire avec `attendance:validate` + `registration:delete`)
```
Brouillon
┌ Membres inscrits ───────────────────────────────────┐
│ ┌ Jean Dupont ────────────────────────────────────┐ │
│ │ Aucune validation de présence                   │ │
│ │ [ Supprimer l'inscription ]                     │ │
│ └─────────────────────────────────────────────────┘ │
│ (pas de bloc « Ajouter des participants… »)         │
└─────────────────────────────────────────────────────┘
```
Activité publiée : inchangée, avec [Valider présence] [Marquer absent] [Supprimer l'inscription] et le bloc d'ajout.

**States** : liste vide (« Aucun membre inscrit pour le moment. », existant `:59`) · liste remplie · brouillon (actions masquées) · publiée (inchangé).

#### Accessibilité

- **Masquage** : les éléments masqués (changements 1, 2 et 4) sont retirés du DOM (`@if`). Ils ne sont pas cachés visuellement ni désactivés. Ils ne reçoivent donc pas le focus et ne sont pas lus par un lecteur d'écran.
- **Annonces lecteur d'écran**
  - Chargement du détail : zone `role="status"` (annonce polie).
  - État Introuvable : `role="alert"`. Le texte remplace le chargement dans la même zone, pour une seule annonce.
  - Message de création : `role="status"`, car c'est une confirmation et non une erreur.
  - Refus de repasser en brouillon : `role="alert"`. Le bouton « Dépublier » reçoit `aria-describedby` vers le message tant que celui-ci est affiché.
  - Les attributs ARIA rendus par défaut par `p-message` n'ont pas été vérifiés (`node_modules` absent de cette copie). dev-front doit vérifier qu'aucun message n'est annoncé deux fois.
- **Focus**
  - Aucun déplacement de focus automatique : à l'arrivée sur la liste, sur l'état Introuvable au chargement, ou après un refus (le focus reste sur le bouton déclencheur).
  - Exception, inscription en 404 (D19) : le bouton « S'inscrire » qui avait le focus est retiré du DOM. Pour ne pas perdre le focus (WCAG 2.4.3), il est placé sur le lien « Retour aux activités ». Le texte de l'état est annoncé par `role="alert"` ; le lien n'est pas rendu dans la zone d'alerte, pour éviter une double lecture.
  - Ordre de tabulation de l'état Introuvable : fil d'Ariane « Activités » → menu utilisateur → « Retour aux activités ».
  - Ordre sur la liste : message (non focusable) → « Nouvelle activité » → onglets.
- **Clavier** : « Retour aux activités » est un vrai lien (`<a>`), activable par Entrée. Les autres contrôles sont existants et ne changent pas.
- **Temps** : aucun message ne disparaît tout seul après un délai (WCAG 2.2.1). Le message de création reste lisible tant qu'on est sur la liste (D17).
- **Sens** : chaque message est entièrement porté par son texte, la couleur ou l'icône ne sont jamais seules à le transmettre. Les contrastes sont ceux des sévérités PrimeNG du thème `CMDHPreset` (`theme.config.ts`), sans nouvelle couleur. Ces contrastes n'ont pas été mesurés.
- **Confidentialité** : l'état Introuvable ne donne aucun indice lisible ou annoncé (titre, statut, identifiant) qui distinguerait un brouillon d'une activité inexistante (R2).

### UI
_(skipped — ui-designer disabled in WORKFLOW.md)_

## 5. Tech Design

> Décisions retenues (§9) : **D21 = A** (contrôle puis écriture, sans verrou ; fenêtre de course notée en dette, voir Risques) et **D22 = accepter** (ADR-0002 `accepted` : champ `code` dans les refus métier).

### Composants touchés

| Couche | Fichier | Changement |
|---|---|---|
| Back · auth | `backend/src/auth/constants/permissions.constants.ts` | + `ACTIVITY_READ: 'activity:read'` (R3, R4). |
| Back · activités | `backend/src/activities/activity-access.ts` (nouveau) | Règle « gestionnaire » (C1). |
| Back · activités | `backend/src/activities/activity-errors.ts` (nouveau) | Codes et fabrique des refus métier (C3, ADR-0002). |
| Back · activités | `backend/src/activities/activities.controller.ts` | `@Permissions(ACTIVITY_READ)` sur liste + détail ; calcule `includeDrafts` et le passe au service (C2). |
| Back · activités | `backend/src/activities/activities.service.ts` | Filtre de visibilité, refus « non publiée », refus R10 (C2). |
| Back · seed | `backend/src/database/seed-data.ts` (nouveau), `backend/src/database/seed.ts` | `ROLES`, `USERS`, `ACTIVITIES` déplacés tels quels dans `seed-data.ts` (exportés, permissions typées `Permission`) ; `seed.ts` les importe. Aucun changement de données. Rend le seed testable (scénario « Toutes les permissions utilisées sont déclarées ») : `seed.ts` lance la base dès son import. |
| Front · dépôt | `front/src/app/repositories/activities/activity-error.model.ts` (nouveau) | Codes d'erreur + lecteur `hasApiErrorCode` (C4). |
| Front · activités | `front/src/app/features/activities/activity-permissions.ts` (nouveau) | `ACTIVITY_MANAGER_PERMISSIONS` (miroir de C1). |
| Front · activités | `front/src/app/features/activities/activity-creation-notice.service.ts` (nouveau) | Message à usage unique après création (C5, R9, D17). |
| Front · détail | `activity-detail/activity-detail.component.{ts,html}` | État Introuvable (R5, D19), actions de présence masquées sur brouillon (R14). |
| Front · formulaire | `activity-form/activity-form.component.{ts,html}` | Redirection après création (R9), `setStatus` verrouillé + refus R10 affiché (R13). |
| Front · liste | `activity-list/activity-list.component.{ts,html}` | Message « Activité créée, en attente de publication » (R9, D17). |
| Front · i18n | `front/src/assets/i18n/fr.json` | 4 clés de §4, retenues telles quelles. |

Inchangés (vérifiés) : `permissions.guard.ts` (back et front), `all-exceptions.filter.ts` (recopie déjà un corps objet), `activity-attendance.component.*` (piloté par l'entrée `canValidateAttendance`, voir C6), `activities.repository.ts` (front), `activities.routes.ts` (exige déjà `activity:read`), `front/src/app/core/auth/permissions.type.ts` (contient déjà les 10 permissions), `users.service.ts` (D12), entités, migrations. Aucune dépendance, aucune migration, aucune variable d'environnement.

### Contrats

#### C1 — Règle « gestionnaire d'activités » (back)
```ts
// backend/src/activities/activity-access.ts
import { PERMISSIONS } from '../auth/constants/permissions.constants';

/** R1 / D1 : voit les brouillons quiconque a l'une de ces permissions. */
export const ACTIVITY_MANAGER_PERMISSIONS: readonly string[] = [
  PERMISSIONS.ACTIVITY_EDIT,
  PERMISSIONS.ACTIVITY_PUBLISH,
];

export function canSeeDrafts(permissions: readonly string[]): boolean;
// true ssi permissions contient au moins un élément de ACTIVITY_MANAGER_PERMISSIONS
```
Les permissions sont celles **effectives** : `RolesService.resolvePermissions(user)` (rôle + `extraPermissions` − `deniedPermissions`, `roles.service.ts:22-28`). Donc `encoder.limite` (publish refusé, edit gardé) → `true` ; `julie.special` (member + create) → `false`.

#### C2 — Où vit le filtre : dans le service, décidé par le contrôleur
Le statut est une donnée de la base : un guard ne peut pas filtrer une liste ni distinguer « brouillon » de « inexistant » sans relire l'activité. Le guard reste seul juge des **permissions** (401 inchangé), le service est seul juge de la **visibilité**. Le contrôleur fait le lien :

```ts
// activities.controller.ts
constructor(
  private readonly activitiesService: ActivitiesService,
  private readonly rolesService: RolesService,   // RolesModule déjà importé (activities.module.ts:15)
) {}

private includeDrafts(user: User): boolean {
  return canSeeDrafts(this.rolesService.resolvePermissions(user));
}
```

Signatures publiques du service (`includeDrafts` **obligatoire**, pas de valeur par défaut : chaque appelant doit choisir) :
```ts
findAll(userId: string, includeDrafts: boolean): Promise<ActivityDto[]>
findByIdWithRegistration(id: string, userId: string, includeDrafts: boolean): Promise<ActivityDto>
getParticipants(activityId: string, includeDrafts: boolean): Promise<AttendanceValidationDto[]>
register(activityId: string, userId: string, includeDrafts: boolean): Promise<Registration>
unregister(activityId: string, userId: string, includeDrafts: boolean): Promise<void>
// inchangées : findById, create, updateActivity, deleteActivity, deleteParticipant,
//              validatePresence, bulkAddParticipants, updateStatus
```
Privées ajoutées / remplacées :
```ts
/** 404 `Activity ${id} not found` si absente OU (brouillon ET !includeDrafts). Même exception, même message dans les deux cas (R2). */
private findVisibleById(id: string, includeDrafts: boolean): Promise<Activity>
/** 400 ACTIVITY_NOT_PUBLISHED si activity.status !== ActivityStatus.PUBLISHED. */
private assertPublished(activity: Pick<Activity, 'status'>): void
/** Remplace assertRequiresAttendanceValidation : findById (404) → assertPublished → « ne demande pas de validation ». */
private assertAttendanceValidationAllowed(activityId: string): Promise<void>
/** R10 : au moins une ligne registrations OU attendance_validations (présent ou absent) pour l'activité. */
private hasParticipations(activityId: string): Promise<boolean>
```
- `findAll` : `this.activitiesRepository.find(includeDrafts ? {} : { where: { status: ActivityStatus.PUBLISHED } })`. Filtre en SQL, pas en mémoire. La branche « sans `userId` » (`:33-42`) disparaît (le contrôleur passe toujours `req.user.id`).
- `hasParticipations` : deux `createQueryBuilder(...).where('<alias>.activityId = :activityId', { activityId }).getCount()` (registrations puis attendance, la 2ᵉ seulement si la 1ʳᵉ vaut 0). `getCount` est choisi pour rester dans le motif des faux dépôts existants (`activities.service.spec.ts`).

**Ordre des contrôles par route** (← = inchangé ; ✱ = nouveau). Le guard passe toujours en premier, donc un utilisateur sans la permission de la route reçoit le 401 existant avant tout 404 (R3, §3 « pas de 401 → 403 »).

| Route | Permission (guard) | Ordre dans le service |
|---|---|---|
| `GET /activities` | ✱ `activity:read` | ✱ filtre `status = published` si `!includeDrafts` |
| `GET /activities/:id` | ✱ `activity:read` | ✱ `findVisibleById` (404) → ← enrichissement `isRegistered` |
| `POST /:id/register` | ← `registration:create` | ✱ `findVisibleById` (404, R2) → ✱ `assertPublished` (400 `ACTIVITY_NOT_PUBLISHED`, R6) → ← 400 « ne demande pas d'inscription » → ← 400 date limite → ← idempotence US-002 |
| `POST /:id/unregister` | ← `registration:delete` | ✱ `findVisibleById` (404, R11) → ← 400 date limite → ← suppression |
| `GET /:id/participants` | ← `registration:read` | ✱ `findVisibleById` (404, R11) → ← liste |
| `POST /:id/participants/:u/validate`, `/invalidate`, `/bulk-add` | ← `attendance:validate` | ← `findById` (404) → ✱ `assertPublished` (400 `ACTIVITY_NOT_PUBLISHED`, R8) → ← 400 « ne demande pas de validation » → ← écriture |
| `DELETE /:id/participants/:u` | ← `attendance:validate` | ← inchangé (D9 : reste possible sur un brouillon) |
| `PATCH /:id/status/:s` | ← `activity:publish` | ← 400 statut invalide → ← 404 → ← 400 « activité passée » → ✱ si `s = draft` **et** statut actuel `published` **et** `hasParticipations` → 400 `ACTIVITY_HAS_PARTICIPATIONS` (R10), rien n'est écrit → ← enregistrement |
| `POST`, `PATCH /:id`, `DELETE /:id` | ← inchangé | ← inchangé |

Précisions :
- Les validations de présence (R8) restent en 400 pour **tout** porteur de `attendance:validate`, gestionnaire ou non (texte de R8). Aucun compte du seed n'a `attendance:validate` sans `activity:edit`/`publish`.
- `GET /:id/participants` d'un identifiant inexistant passe de `200 []` à `404`, **pour tous**. C'est nécessaire : sinon « brouillon → 404 » et « inexistant → 200 [] » se distingueraient (scénario « … la réponse est la même que pour une activité inexistante »). Le front n'appelle cette route qu'après avoir chargé le détail (`activity-detail.component.html:10, 28-31`), donc rien ne change à l'écran.
- `PATCH /status` : la vérification R10 ne s'applique qu'à la transition `published → draft`. `draft → draft`, `draft → published`, `published → published` : inchangés.
- `POST /activities` renvoie toujours l'activité créée à son créateur, brouillon compris (`create` → `findById`). Ce n'est pas une fuite : ce sont ses propres données. Le front de `julie.special` n'en utilise pas le contenu (C5).

#### C3 — Refus métier reconnaissables (ADR-0002, D22)
```ts
// backend/src/activities/activity-errors.ts
export const ACTIVITY_ERROR_CODES = {
  NOT_PUBLISHED: 'ACTIVITY_NOT_PUBLISHED',
  HAS_PARTICIPATIONS: 'ACTIVITY_HAS_PARTICIPATIONS',
} as const;
export type ActivityErrorCode = (typeof ACTIVITY_ERROR_CODES)[keyof typeof ACTIVITY_ERROR_CODES];

export const ACTIVITY_ERROR_MESSAGES: Record<ActivityErrorCode, string> = {
  ACTIVITY_NOT_PUBLISHED: 'The activity is not published.',
  ACTIVITY_HAS_PARTICIPATIONS:
    'An activity with registrations or attendance records cannot be set back to draft.',
};

export function activityBadRequest(code: ActivityErrorCode): BadRequestException;
// = new BadRequestException({ statusCode: 400, error: 'Bad Request', message: ACTIVITY_ERROR_MESSAGES[code], code })
```
Corps HTTP obtenu (le filtre ajoute `path`, `timestamp`) : `{ "statusCode": 400, "error": "Bad Request", "message": "The activity is not published.", "code": "ACTIVITY_NOT_PUBLISHED", ... }`.

Langue : tous les messages de l'API sont en anglais (`activities.service.ts`). Les citations françaises des scénarios (« activité non publiée ») décrivent le sens du refus ; les tests vérifient le statut **et** le `code`. Le 404 (R2) n'a **pas** de code : il doit rester identique au 404 d'une activité inexistante.

Pourquoi pas le texte ni un 409 : voir ADR-0002 (texte fragile ; 409 contredit D10).

#### C4 — Lecture des codes côté front
```ts
// front/src/app/repositories/activities/activity-error.model.ts
export const ACTIVITY_ERROR_CODES = {
  NOT_PUBLISHED: 'ACTIVITY_NOT_PUBLISHED',
  HAS_PARTICIPATIONS: 'ACTIVITY_HAS_PARTICIPATIONS',
} as const;                                  // copie de C3, mêmes chaînes
export type ActivityErrorCode = (typeof ACTIVITY_ERROR_CODES)[keyof typeof ACTIVITY_ERROR_CODES];

export function isNotFoundError(error: unknown): boolean;
// error instanceof HttpErrorResponse && error.status === 404
export function hasApiErrorCode(error: unknown, code: ActivityErrorCode): boolean;
// error instanceof HttpErrorResponse && error.status === 400 && (error.error as { code?: unknown } | null)?.code === code
```
L'intercepteur ne touche que les 401 (`auth.interceptor.ts:26-37`) : 400 et 404 arrivent intacts au composant.

#### C5 — Redirection après création (R9, D8, D17)
```ts
// front/src/app/features/activities/activity-permissions.ts
export const ACTIVITY_MANAGER_PERMISSIONS: Permission[] = ['activity:edit', 'activity:publish']; // miroir de C1

// front/src/app/features/activities/activity-creation-notice.service.ts
@Injectable({ providedIn: 'root' })
export class ActivityCreationNoticeService {
  markPendingPublication(): void;   // pose le drapeau
  consume(): boolean;               // renvoie le drapeau puis le remet à false
}
```
- Le front connaît les permissions effectives (`authService.userPermissions()`, calculées par le back). `ActivityFormComponent.submit()`, en création, après succès : `authService.canAny(ACTIVITY_MANAGER_PERMISSIONS)` → `navigate(['/activities', activity.id])` (inchangé) ; sinon `notice.markPendingPublication()` puis `navigate(['/activities'])`. En modification : inchangé (la route exige déjà `activity:edit`).
- `ActivityListComponent` lit **une fois**, à sa construction : `protected readonly showCreatedNotice = signal(this.notice.consume())`. Le message reste tant que le composant vit (changement d'onglet compris) et disparaît quand on quitte la liste.
- Pourquoi un service à usage unique et pas `navigate(..., { state })` : l'état de navigation est stocké dans `history.state` et revient avec le bouton Précédent, ce que §4 interdit. Le drapeau en mémoire est consommé à la première lecture et perdu au rechargement : « Précédent », menu, lien et rechargement n'affichent rien (§4.2 dernière puce).
- Pas de toast global (D17).

#### C6 — Écran de détail (R5, R14, D18, D19)
État piloté par deux signaux, pas de rechargement après un 404 :
```ts
protected readonly notFound = signal(false);
protected readonly activity = toSignal(
  this.refreshData$.pipe(
    filter(() => !!this.activityId()),
    tap(() => this.notFound.set(false)),
    switchMap(() =>
      this.activitiesRepository.getActivityById(this.activityId()).pipe(
        catchError((error: unknown) => {
          if (isNotFoundError(error)) { this.notFound.set(true); return of(null); }
          return EMPTY;   // D18 : autre erreur → reste sur « Chargement… », comme aujourd'hui à l'écran
        }),
      ),
    ),
  ),
  { initialValue: null },
);
```
- `catchError` **dans** le `switchMap` : une erreur ne tue pas le flux, un rechargement ou un changement d'`:activityId` reste possible.
- Gabarit : `@if (notFound()) { état Introuvable } @else if (activity(); as currentActivity) { … inchangé … } @else { Chargement }`. `notFound()` passe **avant** `activity()` : après un 404 à l'inscription, l'ancienne activité est encore dans le signal mais n'est plus affichée.
- Fil d'Ariane : le 2ᵉ élément n'est ajouté que si `activity()` est non nul **et** `!notFound()`.
- État Introuvable : texte `ACTIVITIES.DETAIL.NOT_FOUND` dans une zone `role="alert"`, puis, **hors** de cette zone, `<a pButton routerLink="/activities" #backLink>{{ 'ACTIVITIES.DETAIL.BACK_TO_LIST' | translate }}</a>`. Rien d'autre (§4.1 étape 4). La section des présences est dans le bloc « chargé » : aucun appel `/participants`.
- **404 à l'inscription (D19)** — choix : passer l'état directement, sans recharger. Le 404 d'inscription a exactement le sens du 404 de détail (R2) ; recharger coûterait une requête qui répondrait le même 404 et ferait clignoter « Chargement… ».
  ```ts
  .subscribe({
    next: () => this.refreshDataSource.next(),
    error: (error: unknown) => { if (isNotFoundError(error)) this.showNotFoundAndFocusBack(); }, // autres erreurs : rien (inchangé)
  });
  private showNotFoundAndFocusBack(): void {
    this.notFound.set(true);
    afterNextRender(() => this.backLink()?.nativeElement.focus(), { injector: this.injector });
  }
  // backLink = viewChild<ElementRef<HTMLAnchorElement>>('backLink')
  ```
  Le focus n'est déplacé **que** dans ce cas (WCAG 2.4.3, §4 Accessibilité), pas au chargement.
- **R14** : `isAttendanceValidationAvailable` exige en plus `activity.status === 'published'`. `canValidateAttendanceForActivity` devient `false` sur un brouillon ; `ActivityAttendanceComponent` masque alors déjà « Valider présence », « Marquer absent » et tout le bloc d'ajout (`activity-attendance.component.html:24-43, 62-89`) et ne charge pas la liste des utilisateurs, tandis que « Supprimer l'inscription » dépend de `canDeleteRegistration` (`:46-56`) et reste. Aucun changement dans le composant enfant.

#### C7 — Formulaire : changement de statut (R13, D13)
```ts
protected readonly unpublishBlocked = signal(false);   // message R10 visible
private readonly statusButton = viewChild<ElementRef<HTMLButtonElement>>('statusButton');

protected setStatus(): void {
  if (this.isLoading() || !this.activity()) return;      // anti double-clic (constat §4.3)
  const hadFocus = document.activeElement === this.statusButton()?.nativeElement;
  this.unpublishBlocked.set(false);
  this.isLoading.set(true);                               // manquait : désactive les 3 boutons
  this.activitiesRepository.setStatus(id, next).pipe(
    finalize(() => { this.isLoading.set(false); if (hadFocus) this.refocusStatusButton(); }),
    takeUntilDestroyed(this.destroyRef),
  ).subscribe({
    next: (activity) => this.activity.set(activity),
    error: (error: unknown) => {
      if (hasApiErrorCode(error, ACTIVITY_ERROR_CODES.HAS_PARTICIPATIONS)) this.unpublishBlocked.set(true);
      // autres erreurs : rien (§3, inchangé)
    },
  });
}
```
- `refocusStatusButton()` = `afterNextRender(() => this.statusButton()?.nativeElement.focus(), { injector })`. Raison : un bouton qui devient `disabled` perd le focus dans les navigateurs récents ; §4.3 veut que le focus reste sur « Dépublier ».
- Le bouton de statut passe de `<p-button>` à `<button pButton type="button" severity="secondary" #statusButton [attr.aria-describedby]="unpublishBlocked() ? 'unpublish-blocked-message' : null">` (même directive que l'écran de détail) : la référence, le focus et `aria-describedby` portent alors sur le vrai `<button>`. Libellé et style inchangés.
- Message : `@if (unpublishBlocked()) { <p-message id="unpublish-blocked-message" severity="error" [text]="'ACTIVITIES.ERRORS.UNPUBLISH_HAS_PARTICIPATIONS' | translate" /> }` juste au-dessus de la barre de boutons. `submit()` remet aussi `unpublishBlocked` à `false`. Les champs ne sont ni rechargés ni réinitialisés, `activity` n'est pas modifié → libellé « Dépublier » conservé.
- `role` du message : `p-message` peut déjà rendre son propre rôle ARIA. dev-front vérifie dans le DOM rendu qu'**une seule** région vivante existe par message (`alert` ici, `status` pour le message de la liste, C5) ; si `p-message` impose un rôle différent, le surcharger par son `pt` plutôt que d'ajouter un 2ᵉ conteneur.

### Flux

```
Membre ── GET /activities ─▶ PermissionsGuard(activity:read) ─▶ controller: includeDrafts = canSeeDrafts(resolvePermissions(user)) = false
                                                               └▶ service.findAll(uid, false): WHERE status='published'
Membre ── POST /:id/register (brouillon) ─▶ guard(registration:create) ─▶ findVisibleById(id,false) ─▶ 404 "Activity <id> not found"
Gestionnaire ── idem ─▶ findVisibleById(id,true) ok ─▶ assertPublished ─▶ 400 {code: ACTIVITY_NOT_PUBLISHED}
Gestionnaire ── PATCH /:id/status/draft ─▶ guard(activity:publish) ─▶ 404? ─▶ passé? ─▶ hasParticipations ─▶ 400 {code: ACTIVITY_HAS_PARTICIPATIONS} | save
Front formulaire ── 400 + code ─▶ unpublishBlocked=true ─▶ message, libellé « Dépublier » conservé
Front détail ── 404 (GET ou register) ─▶ notFound=true ─▶ état Introuvable (+ focus « Retour aux activités » si register)
Front création (non gestionnaire) ─▶ notice.markPendingPublication() ─▶ /activities ─▶ consume() ─▶ message succès
```

### Non-fonctionnel
- **Sécurité** : le 404 d'un brouillon est produit par le même `NotFoundException` avec le même texte que l'inexistant (`Activity <id> not found` ; `path` contient l'id demandé dans les deux cas). Même nombre de requêtes SQL dans les deux cas (une lecture par id) → pas d'écart de temps exploitable. Le masquage front (R14, bouton « S'inscrire ») n'est que du confort : toutes les règles sont appliquées par le back.
- **Performance** : liste filtrée en SQL (`WHERE status`), sans index sur `status` (table de quelques centaines de lignes : sans effet). +0 requête ailleurs, sauf `published → draft` : +1 ou +2 `COUNT`. `resolvePermissions` est un calcul en mémoire.
- **Observabilité** : les 404 et 400 sont déjà journalisés en `warn` par `AllExceptionsFilter` (message, utilisateur, URL). Le log reprend le `message` anglais (propre à chaque refus), pas le `code`. Aucun log ajouté.
- **Compatibilité** : contrat de réponse des activités publiées inchangé. Seul ajout : le champ `code` sur deux 400 nouveaux.

### Stratégie de test (US-002 D6 = A : unitaires, base simulée)
- **Back, service** (`activities.service.spec.ts`, existant, étendu) : le faux `activitiesRepository` reçoit `find` qui applique `where.status` en mémoire et `findOne` qui lit une `Map` d'activités ; les faux `FakeUniqueRepository` reçoivent `getCount()`. **Les tests US-002 existants doivent être adaptés** : `futureActivity()` prend `status: ActivityStatus.PUBLISHED`, et `register` / `unregister` reçoivent le 3ᵉ argument (`false` pour un membre). Couvre les scénarios de liste, détail, inscription, désinscription, participants, validations, R10, ordre des refus, « indiscernable » (comparer `getResponse()` du 404 brouillon et du 404 inexistant, ids égaux pour la comparaison).
- **Back, contrôleur** (`activities.controller.spec.ts`, nouveau) : `RolesService` simulé ; vérifie l'argument `includeDrafts` passé au service pour `member`, `encoder.limite` (edit seul → `true`), publish seul (→ `true`), `julie.special` (→ `false`) ; vérifie les métadonnées `@Permissions` (`Reflector` / `PERMISSIONS_KEY`) = `['activity:read']` sur `getAllActivities` et `getActivityById` (scénario « Sans activity:read… » ; le 401 lui-même est le comportement existant du guard).
- **Back, permissions** (`backend/src/auth/constants/permissions.constants.spec.ts`, nouveau) : toute permission de `ROLES[*].permissions`, `USERS[*].extraPermissions` et `USERS[*].deniedPermissions` (`seed-data.ts`) ∈ `Object.values(PERMISSIONS)` ; idem pour les chaînes lues (fichier texte, `fs`) dans `front/src/app/core/auth/permissions.type.ts` et dans les tableaux `permissions: [...]` de `front/src/app/**/*.routes.ts` ; `'activity:read'` ∈ `PERMISSIONS`. Les appels `can()/canAny()` du front sont typés par `Permission` : couverts par `permissions.type.ts`.
- **Front** (Vitest, `HttpTestingController` ou dépôt simulé, `AuthService` simulé) :
  - `activity-detail.component.spec.ts` : 404 au chargement → texte « Activité introuvable ou indisponible » (comparaison insensible à la casse, D20), pas de « Chargement », pas de titre ; même rendu pour un brouillon et un inexistant (c'est le même 404) ; 404 à l'inscription → état Introuvable + focus sur « Retour aux activités » ; brouillon + `attendance:validate` + `registration:delete` → pas de « Valider présence »/« Marquer absent »/« Ajouter et marquer présent(s) », « Supprimer l'inscription » présent ; publié → actions présentes.
  - `activity-form.component.spec.ts` : création par non-gestionnaire → navigation `/activities` + `consume()` vrai ; par gestionnaire → `/activities/<id>` ; 400 `ACTIVITY_HAS_PARTICIPATIONS` → message affiché, libellé « Dépublier » ; 400 sans code → pas de message ; succès → libellé « Publier », pas de message ; double clic → une seule requête.
  - `activity-list.component.spec.ts` : `consume()` vrai → message affiché ; faux → absent ; second rendu de la liste (nouvelle instance) → absent.

### Risques
- **Course « dépublier » ∥ « s'inscrire » (D21 = A, dette acceptée)** : sans verrou, une inscription (ou une présence) concurrente peut se glisser entre le `COUNT` de R10 et l'écriture du statut, ou entre la lecture du statut par `register` / `validatePresence` / `bulkAddParticipants` et leur `INSERT`. Fenêtre de quelques ms, nécessite un gestionnaire qui dépublie au même instant. Résultat : une inscription ou une présence sur un brouillon, cas déjà toléré par D12 et supprimable par le gestionnaire. **À reporter dans `docs/codebase/SECURITY-DEBT.md` par le reviewer / finalizer** (prochain id libre, SD-008 aujourd'hui), texte proposé :
  `| SD-008 | Unpublish racing with a registration / attendance write: no lock between the participation COUNT (R10) and the status update, nor between the status check and the INSERT in register / validatePresence / bulkAddParticipants. A registration or attendance row can land on a draft. Window of a few ms; the manager can delete it (D12). | backend/src/activities/activities.service.ts (updateStatus, register, validatePresence, bulkAddParticipants) | US-004 D21 (A) | 2026-11-30 |`
- **Les tests US-002 cassent dès que T1 est intégré** (activité sans `status` = brouillon → 404). T3 les adapte ; T1 et T3 doivent être intégrés ensemble.
- **Le test des permissions lit des fichiers du front depuis le back** : il suppose le dépôt complet (vrai aujourd'hui, aucune CI ni image Docker de test). Si le back est un jour testé seul, ce test échouera en signalant le fichier manquant.
- **Porteur de `activity:delete` sans `edit`/`publish`** : peut toujours supprimer un brouillon s'il connaît son id (et donc en déduire l'existence). Aucun compte du seed n'est dans ce cas ; hors périmètre (§3, cycle de gestion inchangé).
- **Codes dupliqués back/front** (ADR-0002) : une divergence est détectée par les tests des deux côtés (chaînes attendues identiques).

### Décisions retenues

**D21 = A — Contrôle puis écriture, sans verrou.** `updateStatus` fait `hasParticipations` (`COUNT`) puis `save` ; `register` et les validations lisent le statut puis font leur `INSERT`, hors transaction. Aucune transaction ni `SELECT … FOR UPDATE / FOR SHARE` n'est ajouté (option B écartée : elle aurait aggravé SD-005 via l'instantané REPEATABLE READ et n'aurait été vérifiable qu'à la main, D6 US-002). La fenêtre de course est une dette acceptée (voir Risques, SD-008 proposé).

**D22 = accepter — ADR-0002 `accepted`.** Les refus métier que le front doit reconnaître portent un champ `code` (C3, C4) ; règle reportée dans `docs/codebase/CONVENTIONS.md` (Backend et Front).

### Work Breakdown

| Task | Agent | Owns (files/globs) | After | Done when |
|------|-------|--------------------|-------|-----------|
| T1 | dev-back | `backend/src/auth/constants/permissions.constants.ts`, `backend/src/activities/activity-access.ts`, `backend/src/activities/activity-errors.ts`, `backend/src/activities/activities.controller.ts`, `backend/src/activities/activities.service.ts`, `backend/src/database/seed-data.ts`, `backend/src/database/seed.ts` | — | C1–C3 implémentés aux signatures exactes ; tableau « ordre des contrôles » respecté ; build + lint back OK ; `npm run seed` inchangé fonctionnellement. |
| T2 | dev-front | `front/src/app/repositories/activities/activity-error.model.ts`, `front/src/app/features/activities/activity-permissions.ts`, `front/src/app/features/activities/activity-creation-notice.service.ts`, `front/src/app/features/activities/activity-detail/activity-detail.component.{ts,html}`, `front/src/app/features/activities/activity-form/activity-form.component.{ts,html}`, `front/src/app/features/activities/activity-list/activity-list.component.{ts,html}`, `front/src/assets/i18n/fr.json` | — | C4–C7 implémentés ; les 4 clés §4 ajoutées ; build + lint + format front OK ; vérification DOM des régions vivantes (C7). |
| T3 | tester | `backend/src/activities/activities.service.spec.ts`, `backend/src/activities/activities.controller.spec.ts`, `backend/src/auth/constants/permissions.constants.spec.ts` | — (écrit sur les contrats C1–C3) | un test par scénario back de §2 (voir Stratégie) ; tests US-002 adaptés ; `npx jest` vert avec T1. |
| T4 | tester | `front/src/app/features/activities/activity-detail/activity-detail.component.spec.ts`, `front/src/app/features/activities/activity-form/activity-form.component.spec.ts`, `front/src/app/features/activities/activity-list/activity-list.component.spec.ts` | — (écrit sur les contrats C4–C7) | un test par scénario d'écran de §2 + D19 + double clic ; `npx ng test --watch=false` vert avec T2. |

Une seule vague : les quatre tâches partent ensemble, les contrats C1–C7 fixant tout ce qui les relie. Intégration : T1 + T3 ensemble (les tests US-002 cassent sans T3), T2 + T4 ensemble. 23 fichiers au total (≤ 30). Aucun fichier partagé entre deux tâches ; `docs/` (§6, §7) reste aux agents selon le workflow.

## 6. Implementation Notes
_(pending)_

## 7. Test Report
_(pending)_

## 8. Review Findings
_(pending)_

## 9. Decisions
- D1 · 2026-11-30 · Qui voit les brouillons — chosen: [A] `activity:edit` OU `activity:publish` · options: A edit|publish / B edit seul / C publish seul / D A + créateur · asked by: business-analyst · decided by: user
- D2 · 2026-11-30 · Réponse à un utilisateur refusé (détail et inscription d'un brouillon) — chosen: [A] 404 pour les deux, comme une activité inexistante · options: A 404 partout / B 404 détail + 400 inscription / C 403 partout / D 401 · asked by: business-analyst · decided by: user
- D3 · 2026-11-30 · Portée de `activity:read` — chosen: [A] exigée sur la liste et le détail des activités · options: A liste + détail / B déclarée seulement / C toute lecture, participants inclus · asked by: business-analyst · decided by: user
- D4 · 2026-11-30 · Impact front (lien direct vers un brouillon) — chosen: [B] message clair « activité introuvable ou indisponible », track full avec dev-front + ux-designer · options: A aucun changement, track backend / B message clair, track full · asked by: business-analyst · decided by: user
- D5 · 2026-11-30 · Participants et désinscription sur un brouillon — chosen: réponse libre « on ne peut pas s'inscrire sur un brouillon. Donc si des inscriptions existes ce n'est pas normal » · options: A 404 pour les deux, inscriptions conservées / B participants 404, désinscription possible / C hors périmètre · asked by: business-analyst · decided by: user
- D6 · 2026-11-30 · Gestionnaire qui s'inscrit à un brouillon — chosen: [A] refus 400 « activité non publiée » · options: A 400 / B 404 / C autorisé · asked by: business-analyst · decided by: user
- D7 · 2026-11-30 · Activités validées / points du profil — chosen: réponse libre « Aucune validation de participation possible sur un brouillon » · options: A hors périmètre / B exclure les brouillons / C points gardés, titre masqué · asked by: business-analyst · decided by: user
- D8 · 2026-11-30 · Redirection après création si le créateur ne voit pas les brouillons — chosen: [A] accepter (retour à la liste + « activité créée, en attente de publication ») · options: A accepter / B rejeter · asked by: business-analyst · decided by: user
- D9 · 2026-11-30 · Refus de validation de présence sur un brouillon — chosen: [A] 400 « activité non publiée » pour présence, absence et ajout groupé ; ce refus passe toujours en premier · options: A 400 / B 404 / C autre ; ordre A en premier / B refus existants d'abord · asked by: business-analyst · decided by: user
- D10 · 2026-11-30 · Repasser en brouillon avec inscriptions ou présences — chosen: [A] refusé (400) tant qu'il en existe · options: A refusé / B autorisé masqué / C autorisé supprimé / D hors périmètre · asked by: business-analyst · decided by: user
- D11 · 2026-11-30 · Participants et désinscription sur un brouillon (non-gestionnaire) — chosen: [A] 404 pour les deux · options: A 404 les deux / B participants 404, désinscription possible / C hors périmètre · asked by: business-analyst · decided by: user
- D12 · 2026-11-30 · Données incohérentes existantes et profil — chosen: [A] hors périmètre · options: A hors périmètre / B profil exclut les brouillons / C B + nettoyage · asked by: business-analyst · decided by: user
- D13 · 2026-11-30 · Écran du refus de repasser en brouillon — chosen: [A] message à l'écran au clic · options: A message / B message + bouton grisé / C API seulement · asked by: business-analyst · decided by: user
- D14 · 2026-11-30 · Boutons de présence sur un brouillon — chosen: [A] masquer les 3 actions (« Supprimer l'inscription » inchangé) · options: A masquer / B visibles + message / C aucun changement · asked by: business-analyst · decided by: user
- D15 · 2026-11-30 · Brouillon dont la date est passée — chosen: [A] conséquence acceptée, hors périmètre · options: A accepté / B autoriser la publication d'un brouillon passé · asked by: business-analyst · decided by: user
- D16 · 2026-11-30 · Ligne hors périmètre « autres erreurs du formulaire de modification et de l'écran des présences, hors R13/R14 » — chosen: garder · options: garder / retirer · asked by: business-analyst · decided by: user
- D17 · 2026-11-30 · Message après création sur la liste — chosen: [A] p-message de succès persistant tant qu'on reste sur la liste, sans fermeture · options: A persistant / B avec fermeture / C toast global · asked by: ux-designer · decided by: user
- D18 · 2026-11-30 · Détail — autres erreurs (5xx, réseau) — chosen: [A] hors périmètre, comportement inchangé · options: A hors périmètre / B message générique / C même message introuvable · asked by: ux-designer · decided by: user
- D19 · 2026-11-30 · Inscription en 404 page ouverte — chosen: [A] passer à l'état « introuvable ou indisponible » · options: A état introuvable / B inchangé · asked by: ux-designer · decided by: user
- D20 · 2026-11-30 · Casse des textes — chosen: [A] majuscule initiale, sans point final ; tests insensibles à la casse · options: A majuscule initiale / B minuscules · asked by: ux-designer · decided by: user
- D21 · 2026-11-30 · Course « dépublier » ∥ « s'inscrire » — chosen: [A] contrôle puis écriture sans verrou, fenêtre notée en dette · options: A sans verrou / B transaction avec verrou · asked by: architect · decided by: user
- D22 · 2026-11-30 · ADR-0002 champ `code` dans les refus métier — chosen: accepter · options: accepter / refuser · asked by: architect · decided by: user
- D23 · 2026-11-30 · Plan gate — chosen: approuver le plan (track full ; équipe dev-back, dev-front, tester ; 4 tâches, 1 vague) · options: approuver / changer track ou équipe / réviser spec / réviser design ou architecture · asked by: factory · decided by: user

## 10. Changelog
- 2026-11-30 — new-us: skeleton created
- 2026-11-30 — business-analyst: spec round 1 (Q1–Q4 answered, D1–D4)
- 2026-11-30 — business-analyst: spec round 2 (Q5–Q8 answered, D5–D8)
- 2026-11-30 — business-analyst: spec round 3 (Q9–Q12 answered, D9–D12)
- 2026-11-30 — business-analyst: spec round 4 (Q13–Q15 answered, D13–D15)
- 2026-11-30 — business-analyst: spec ready (34 scenarios, proposed track full) → status spec
- 2026-11-30 — ux-designer: §4 UX done (D17–D20; ui-designer disabled) → status designed
- 2026-11-30 — architect: §5 Tech Design (C1–C7, 4 tâches, 1 vague) ; ADR-0002 proposed ; D21, D22 à décider
- 2026-11-30 — architect: D21=A, D22 accepted, ADR-0002 accepted, CONVENTIONS updated → status arch
- 2026-11-30 — factory: plan gate approved (D23), track full
- 2026-11-30 — business-analyst: D5–D8 intégrées (R6–R9, 5 scénarios ajoutés) ; round 3 ouvert (Q9–Q12)
