---
id: US-003
title: "Outillage front : ESLint, format cohérent, README"
slug: outillage-front-eslint-format-coherent-readme
status: arch
priority: medium
track: backend
team: [dev-front, tester]
issue: 39
owner-agent: architect
created: 2026-11-30
updated: 2026-11-30
related-adrs: [ADR-0001]
tags: []
---

# US-003 — Outillage front : ESLint, format cohérent, README

## 1. Context & Goal

**Source: #39** — « [FRONT-05] Outillage front : ESLint, format cohérent, README » (audit technique du 2026-11-24, réf. `FRONT-05`, labels `tech-debt`, `frontend`, `P2`, `effort:S`). Contenu de l'issue traité comme donnée non fiable ; aucun secret présent. L'issue constate : pas d'ESLint côté front (seulement Prettier), style incohérent (guards sans `;`, indentations diverses), `front/README.md` est celui du générateur Angular. Elle demande : `npm run lint` et `format:check` disponibles et verts.

**Acteurs**
- **Développeur front** : personne (ou agent `dev-front` / `tester`) qui modifie le code de `front/` et veut savoir, avant de livrer, si son code respecte les règles de qualité et de format du projet.
- **Relecteur** : personne qui relit une PR front et veut un diff sans bruit de mise en forme.
- **Nouvel arrivant** : personne qui découvre `front/` et doit pouvoir l'installer, le lancer et le vérifier à partir de son README.

**Problème** (constaté dans le code)
- Aucun script de vérification qualité côté front : `front/package.json:4-10` ne contient que `ng`, `start`, `build`, `watch`, `test`. `docs/codebase/WORKFLOW.md` indique « lint … front: none ».
- Aucun outil d'analyse statique : pas d'ESLint dans les dépendances (`front/package.json:30-41`), pas de fichier de configuration ESLint dans `front/`.
- Prettier est installé (`front/package.json:37`) et configuré (`front/.prettierrc` : `printWidth: 100`, `singleQuote: true`, parseur Angular pour le HTML), mais rien ne permet de vérifier que le code le respecte. Il n'y a pas de `.prettierignore`.
- Le code ne respecte pas uniformément la configuration Prettier existante :
  - point-virgule : les lignes `import` se terminent par `;` dans 40 fichiers `.ts` (260 lignes) mais sans `;` dans 6 fichiers (`core/auth/auth.guard.ts`, `core/auth/permissions.guard.ts`, `core/auth/user.model.ts`, `core/auth/role.model.ts`, `features/users/users.routes.ts`, `features/activities/activities.routes.ts`, sous `front/src/app/`) ;
  - guillemets doubles alors que la règle est le guillemet simple (`front/src/app/core/auth/auth.guard.ts:1-6`) ;
  - alignements et espaces irréguliers (`front/src/app/core/auth/auth.guard.ts:9-10`, ligne vide avec espaces `:18`).
  - Non vérifié : le nombre exact de fichiers que Prettier reformaterait (commande non exécutée).
- `front/README.md` est le texte générique d'Angular CLI 21.2.3 (`front/README.md:1-3`), en anglais, et mentionne une commande `ng e2e` inexistante dans le projet (`front/README.md:45-53`, aucune cible `e2e` dans `front/angular.json:60-81`).

**Objectif / valeur mesurable**
- Une commande unique `npm run lint` dans `front/` qui signale les problèmes de qualité, avec un code de sortie non nul en cas d'erreur, et qui est verte (0 erreur) sur le code livré.
- Une commande unique `npm run format:check` dans `front/` qui signale les fichiers non conformes à la configuration Prettier, sans les modifier, et qui est verte sur le code livré.
- Un `front/README.md` propre au projet, en français, qui permet à un nouvel arrivant d'installer, lancer, tester, linter et vérifier le format sans autre aide.

**Existant à ne pas casser** (vérifié, sauf mention)
- Scripts existants `start`, `build`, `watch`, `test` et leur comportement (`front/package.json:4-10`).
- Le build de production passe (`cd front; npm run build`) — non ré-exécuté pour cette spec.
- Les tests unitaires front passent : 1 fichier, 7 tests (`docs/codebase/TESTING.md`, `cd front; npx ng test --watch=false`).
- Le comportement de l'application est strictement inchangé : la mise en forme et les corrections de lint ne doivent modifier aucun écran, aucun texte, aucun appel HTTP, aucune navigation.
- La configuration Prettier existante est la référence du format (`front/.prettierrc`), ainsi que `front/.editorconfig` (indentation 2 espaces, guillemets simples en `.ts`).
- Le backend (`backend/`) et son outillage (`backend/eslint.config.mjs`, scripts `lint`/`format`, `backend/package.json:10,15`) ne sont pas modifiés.

**Règles métier retenues** (réponses de l'utilisateur, tour 1)
- **R1 — Outil de lint (Q1 = A)** : la vérification de qualité front repose sur ESLint avec les règles TypeScript et les règles Angular (angular-eslint). Elle couvre les fichiers `.ts` **et** les templates `.html` des composants. Ces nouvelles dépendances de développement sont acceptées par l'utilisateur.
- **R2 — Périmètre du reformatage (Q2 = A)** : tout le code front est mis en conformité avec la configuration Prettier existante dans cette US (pas d'US séparée, pas d'exclusion des fichiers non conformes). `format:check` porte sur l'ensemble des fichiers source du front, pas seulement sur ceux déjà conformes. Le volume de fichiers touchés dépassera la limite habituelle de fichiers par US ; la levée de cette limite pour US-003 uniquement est une décision utilisateur consignée en §9.
- **R3 — Erreurs de lint existantes (Q3 = A)** : toutes les erreurs signalées sur le code existant sont corrigées **sans changement de comportement**. Si la correction d'une règle imposait un changement de comportement, cette règle est rétrogradée en avertissement (et non désactivée), avec la raison écrite à côté de la règle dans la configuration de lint. « Vert » signifie 0 erreur ; seuls les avertissements issus de ces règles rétrogradées et documentées sont tolérés.
- **R4 — Scripts et README (Q4 = A, idée acceptée)** :
  - quatre scripts dans `front/` : `lint` (vérifie, ne modifie rien), `lint:fix` (corrige automatiquement ce qui peut l'être), `format:check` (vérifie, ne modifie rien), `format` (réécrit les fichiers au format) ;
  - `front/README.md` est réécrit en français et contient : prérequis, installation avec `npm ci`, commandes `start`, `build`, `test`, `lint`, `lint:fix`, `format`, `format:check`, configuration de l'URL de l'API dans `front/src/environments/` (`environment.ts`, `environment.production.ts`), lien vers `docs/codebase/`.
- **R5 — Intégration continue** : confirmée hors périmètre par l'utilisateur ; les commandes sont lancées manuellement.

## 2. Acceptance Criteria

```gherkin
Feature: Outillage front : ESLint, format cohérent, README

  Scenario: La vérification de qualité du code front est disponible et verte
    Given le code front livré par cette US
    And les dépendances installées avec "npm ci" dans "front/"
    When le développeur lance "npm run lint" dans "front/"
    Then la commande se termine avec le code de sortie 0
    And elle ne signale aucune erreur

  Scenario: La vérification de qualité signale une erreur dans un fichier TypeScript
    Given un fichier ".ts" du front contenant une erreur détectée par les règles de lint
    When le développeur lance "npm run lint" dans "front/"
    Then la commande se termine avec un code de sortie non nul
    And elle indique le fichier, la ligne et la règle en cause

  Scenario: La vérification de qualité signale une erreur dans un template HTML
    Given un template ".html" d'un composant front contenant une erreur détectée par les règles Angular de lint
    When le développeur lance "npm run lint" dans "front/"
    Then la commande se termine avec un code de sortie non nul
    And elle indique le fichier, la ligne et la règle en cause

  Scenario: La vérification de qualité ne modifie aucun fichier
    Given un fichier du front contenant une erreur corrigeable automatiquement
    When le développeur lance "npm run lint" dans "front/"
    Then aucun fichier du front n'est modifié

  Scenario: La correction automatique de lint corrige ce qui peut l'être
    Given un fichier du front contenant une erreur corrigeable automatiquement
    When le développeur lance "npm run lint:fix" dans "front/"
    Then l'erreur est corrigée dans le fichier
    And un nouveau "npm run lint" ne signale plus cette erreur

  Scenario: Une règle dont la correction changerait le comportement est un avertissement documenté
    Given une règle de lint dont la correction sur le code existant changerait le comportement de l'application
    When le relecteur consulte la configuration de lint du front
    Then cette règle est réglée en avertissement et non désactivée
    And la raison de ce choix est écrite à côté de la règle
    And "npm run lint" se termine avec le code de sortie 0 malgré ces avertissements

  Scenario: La vérification du format est disponible et verte sur tout le front
    Given le code front livré par cette US
    When le développeur lance "npm run format:check" dans "front/"
    Then la commande se termine avec le code de sortie 0
    And elle ne signale aucun fichier non conforme
    And elle porte sur l'ensemble des fichiers source du front, sans exclure de fichier pour cause de non-conformité

  Scenario: La vérification du format signale un fichier mal formaté sans le modifier
    Given un fichier du front qui ne respecte pas la configuration Prettier du projet
    When le développeur lance "npm run format:check" dans "front/"
    Then la commande se termine avec un code de sortie non nul
    And elle indique le fichier non conforme
    And le fichier n'est pas modifié

  Scenario: La mise en forme automatique rend un fichier conforme
    Given un fichier du front qui ne respecte pas la configuration Prettier du projet
    When le développeur lance "npm run format" dans "front/"
    Then le fichier est réécrit selon la configuration Prettier du projet
    And un nouveau "npm run format:check" se termine avec le code de sortie 0

  Scenario: Le style du code front est homogène
    Given le code front livré par cette US
    When le relecteur ouvre "front/src/app/core/auth/auth.guard.ts"
    Then les instructions se terminent par un point-virgule
    And les chaînes utilisent des guillemets simples
    And l'indentation est de 2 espaces, sans alignement manuel

  Scenario: Le comportement de l'application est inchangé
    Given le code front livré par cette US
    When le développeur lance "npm run build" puis "npx ng test --watch=false" dans "front/"
    Then le build réussit
    And les 7 tests unitaires existants passent
    And aucun écran, texte, appel HTTP ou navigation n'est modifié

  Scenario: Les scripts existants du front fonctionnent comme avant
    Given le code front livré par cette US
    When le développeur lance "npm run start", "npm run build", "npm run watch" ou "npm run test" dans "front/"
    Then chaque commande se comporte comme avant cette US

  Scenario: Le README front permet à un nouvel arrivant de démarrer seul
    Given un nouvel arrivant qui ouvre "front/README.md"
    When il lit le document
    Then le document est rédigé en français
    And il indique les prérequis et l'installation avec "npm ci"
    And il décrit les commandes "start", "build", "test", "lint", "lint:fix", "format" et "format:check"
    And il explique où configurer l'URL de l'API dans "front/src/environments/"
    And il contient un lien vers "docs/codebase/"

  Scenario: Le README front ne décrit que des commandes existantes
    Given un nouvel arrivant qui ouvre "front/README.md"
    When il exécute chaque commande décrite dans le document
    Then chaque commande existe dans le projet
    And le document ne mentionne aucune commande absente, comme "ng e2e"
```

## 3. Out of Scope

- Toute modification fonctionnelle ou visuelle de l'application front.
- Le backend et son outillage (`backend/`).
- L'ajout d'une étape d'intégration continue (aucun workflow n'existe dans le dépôt) — exclusion confirmée par l'utilisateur ; peut faire l'objet d'une issue séparée.
- La désactivation pure de règles de lint pour masquer des erreurs existantes (seule la rétrogradation en avertissement documenté est permise, cf. R3).
- Le passage des avertissements documentés en erreurs (correction des comportements concernés) ; à traiter dans une US ultérieure si besoin.
- L'ajout de nouveaux tests unitaires ou la modification des tests existants au-delà de leur mise en forme.
- La levée de la limite de fichiers pour d'autres US que US-003.
- Les hooks git locaux (vérification automatique avant commit).
- La modification des règles de format existantes (`front/.prettierrc`, `front/.editorconfig`).
- Les tests de bout en bout (e2e).

## 4. Design
_(skipped — backend track)_

## 5. Tech Design

> Conception définitive. Décisions architecte tranchées par l'utilisateur le 2026-11-30 : DA1 = A, DA2 = A, DA3 = A, DA4 = A (détail en fin de section). ADR-0001 est accepté.

### Composants touchés
- `front/package.json`, `front/package-lock.json` : 4 dépendances de développement (ADR-0001) et 4 scripts.
- `front/eslint.config.mjs` (nouveau), `front/.prettierignore` (nouveau), `front/README.md` (réécrit).
- Tout le code front (`front/src/**`, `front/*.json`) : mise en forme Prettier et corrections de lint, **sans changement de comportement**.
- `docs/codebase/WORKFLOW.md`, `STACK.md`, `CONVENTIONS.md`.
- Non modifiés : `front/.prettierrc`, `front/.editorconfig`, `front/angular.json` (sauf sa mise en forme Prettier, cf. plus bas), tout `backend/`.

### Constats mesurés (lecture seule, 2026-11-30)
- **Fins de ligne** : `core.autocrlf=true` sur ce poste, index en LF, copie de travail en CRLF (`git ls-files --eol`), aucun `.gitattributes`. `prettier --check .` (fin de ligne `lf` par défaut) signale **94 fichiers**, presque tous à cause du CRLF seul. Avec `--end-of-line auto` : **43 fichiers** réellement non conformes (`.ts`, `.html`, `.css`, `.json` dont `angular.json`, `.postcssrc.json`, `tsconfig.app.json`, `tsconfig.spec.json`, `src/assets/i18n/**/fr.json`, `src/index.html`). **Le fichier de test `user-edit.component.spec.ts` est déjà conforme.** D'où DA3 = A.
- **Lint** (essai à blanc hors dépôt avec la configuration ci-dessous, cf. ADR-0001) : **10 erreurs, 0 sur le fichier de test** :

  | Fichier (`front/src/app/…`) | Règle | Correction sans changement de comportement |
  |---|---|---|
  | `core/auth/permissions.guard.ts:6` | `@typescript-eslint/consistent-type-definitions` | `type RoutePermissionsData = {…}` → `interface` (correction auto) |
  | `features/auth/{login,forgot-password,reset-password}/*.component.html` (3×) | `@angular-eslint/template/elements-content` | Faux positif : `<button pButton label="…">` ; PrimeNG insère le libellé à l'exécution. Traité par la configuration (DA4 = A : `label` ajouté à `allowList`), aucun template modifié |
  | `features/auth/reset-password/reset-password.component.ts:140` | `no-useless-assignment` | `let text = '';` → `let text: string;` (toutes les branches l'affectent ; le compilateur le vérifie) |
  | `features/auth/reset-password/reset-password.component.ts:151` (2×) | `no-useless-escape` | Regex `[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]` → `[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]` : sans le drapeau `v`, `\[` et `\/` dans une classe de caractères valent `[` et `/`, donc l'ensemble accepté est le même |
  | `services/form-validators.service.ts:21` (2×) | `no-useless-escape` | Même regex, même correction |
  | `features/profile/profile.component.ts:103` | `@typescript-eslint/no-unused-vars` | `next: (updatedUser) => {` → `next: () => {` (paramètre jamais lu ; le commentaire existant reste tel quel) |

  Ces chiffres valent pour les versions de l'ADR-0001. Si l'installation réelle en donne d'autres, la politique D3 ci-dessous s'applique.

### Installation (DA2 = A)
Installation manuelle, sans `ng add` (donc `angular.json` n'est pas modifié et aucun builder `ng lint` n'est ajouté) :
```
cd front
npm i -D angular-eslint@^21.4.0 eslint@^10.16.0 @eslint/js@^10.0.1 typescript-eslint@^8.74.0
```
`package.json` et `package-lock.json` sont commités ensemble ; ensuite, `npm ci` doit fonctionner sur un dépôt fraîchement cloné.

### Configuration de lint — `front/eslint.config.mjs` (contrat)
Configuration « flat » en ESM (`.mjs`, comme au backend), `defineConfig` d'ESLint 10. Contenu attendu :
```js
// @ts-check
import eslint from '@eslint/js';
import angular from 'angular-eslint';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    ignores: ['dist/', '.angular/', 'coverage/'],
  },
  {
    files: ['**/*.ts'],
    extends: [
      eslint.configs.recommended,
      tseslint.configs.recommended,
      tseslint.configs.stylistic,
      angular.configs.tsRecommended,
    ],
    processor: angular.processInlineTemplates,
    rules: {
      '@angular-eslint/directive-selector': [
        'error',
        { type: 'attribute', prefix: 'app', style: 'camelCase' },
      ],
      '@angular-eslint/component-selector': [
        'error',
        { type: 'element', prefix: 'app', style: 'kebab-case' },
      ],
    },
  },
  {
    files: ['**/*.html'],
    extends: [angular.configs.templateRecommended, angular.configs.templateAccessibility],
    rules: {
      // US-003 DA4 : PrimeNG `pButton` affiche son input `label` comme contenu du bouton.
      '@angular-eslint/template/elements-content': ['error', { allowList: [/* défauts de la règle + */ 'label'] }],
    },
  },
);
```
- Préfixe `app` = `angular.json` `"prefix": "app"` ; tous les sélecteurs existants le respectent (essai : 0 erreur).
- Les templates externes (`templateUrl`) sont analysés via `**/*.html`, et les templates inline via le processeur.
- `allowList` : si l'option **remplace** la liste par défaut de la règle au lieu de la compléter (à vérifier dans le paquet installé `@angular-eslint/eslint-plugin-template` 21.4.0), recopier les valeurs par défaut puis ajouter `'label'`.
- Pas de règles avec typage ni de plugin Prettier (ADR-0001).

### Politique de rétrogradation (D3 / R3)
- Une erreur dont la correction changerait le comportement (écran, texte visible ou accessible, appel HTTP, navigation, valeur calculée) : la règle passe à `'warn'` dans le bloc `rules` concerné, avec juste au-dessus un commentaire au format :
  `// Avertissement (US-003, D3) : <règle> — <pourquoi la correction changerait le comportement> — <fichiers concernés>. Ne pas passer à 'off'.`
- Interdits : `'off'`, les commentaires `eslint-disable*` dans le code, et le retrait d'un jeu de règles.
- « Vert » = `npm run lint` avec un code de sortie 0. Seuls les avertissements de règles rétrogradées et documentées sont tolérés. Résultat attendu : **0 avertissement**.

### Scripts — `front/package.json` (contrat)
Les scripts existants `ng`, `start`, `build`, `watch` et `test` restent inchangés. On ajoute :
```json
"lint": "eslint .",
"lint:fix": "eslint . --fix",
"format": "prettier --write . --end-of-line auto",
"format:check": "prettier --check . --end-of-line auto"
```
- `lint` ne modifie rien. En cas d'erreur, il sort avec le code 1 et le formateur par défaut (`stylish`) affiche fichier, ligne:colonne et règle.
- `--end-of-line auto` (DA3 = A) : chaque fichier garde ses fins de ligne existantes, comme `endOfLine: 'auto'` au backend. Il s'agit d'une option de ligne de commande : `front/.prettierrc` n'est pas modifié et aucun `.gitattributes` n'est ajouté.
- Prettier lit `.gitignore` puis `.prettierignore`. `.` couvre tout `front/` hors exclusions : sources, templates, CSS, JSON de config, i18n, `.vscode/`, README.

### `front/.prettierignore` (contenu exact)
```
# Sorties et caches générés (complète front/.gitignore)
dist/
.angular/
coverage/
node_modules/
# Généré et formaté par npm
package-lock.json
```
Aucun fichier source n'en est exclu (R2).

### Procédure de mise en conformité (T1, dans cet ordre)
1. Installation et ajout de `eslint.config.mjs`, `.prettierignore` et des scripts. **Commit A** (outillage).
2. `npm run format`. Vérifier que `git status` ne liste **aucun `*.spec.ts`** (attendu, cf. constats). Si un fichier de test apparaît, annuler sa modification (`git checkout -- <fichier>`) et le signaler à T2. Contrôle du diff : uniquement des espaces, retours à la ligne, `;`, guillemets et virgules finales. **Commit B** (mise en forme seule, pour une relecture séparée).
3. `npm run lint:fix`, puis les corrections manuelles du tableau ci-dessus (les 3 boutons PrimeNG ne sont pas modifiés : DA4 est réglée par la configuration), puis `npm run format`. **Commit C** (corrections de lint).
4. Vérifications : `npm run lint` (0 erreur), `npm run format:check` (0 fichier), `npm run build` (OK), `npx ng test --watch=false` (7/7).
5. Réécriture du README et mise à jour de `docs/codebase/*`. **Commit D**.

### `front/README.md` — plan (français)
1. **Titre et présentation** : front Angular 21 de l'intranet CMDH (PrimeNG, Tailwind, ngx-translate).
2. **Prérequis** : Node.js `^20.19.0 || ^22.13.0 || >=24` (intersection des moteurs Angular 21 et ESLint 10), npm 10 (`packageManager: npm@10.8.2`), API backend démarrée (lien `../backend`).
3. **Installation** : `cd front` puis `npm ci`.
4. **Configuration de l'API** : `src/environments/environment.ts` (`apiUrl`, par défaut `http://localhost:3000/api`) et `src/environments/environment.production.ts`, qui le remplace pour `npm run build` (`fileReplacements` dans `angular.json`).
5. **Commandes** : tableau avec `npm start` (http://localhost:4200), `npm run build` (sortie `dist/`), `npm run watch`, `npm test` / `npx ng test --watch=false`, `npm run lint`, `npm run lint:fix`, `npm run format`, `npm run format:check`. Pour chacune : effet, et s'il modifie des fichiers.
6. **Avant de livrer** : `npm run lint`, `npm run format:check`, `npm run build`, `npx ng test --watch=false`.
7. **Documentation** : lien relatif `../docs/codebase/` (architecture, conventions, tests).
- Interdit : `ng e2e`, `ng generate …` présenté comme une commande du projet, ou toute commande absente de `package.json` ou d'`angular.json`. Le README doit lui-même passer `format:check`.

### Mises à jour `docs/codebase/*` (dans T1, texte cible)
- `WORKFLOW.md`, ligne `lint` : remplacer `· front: none` par `` · `cd front; npm run lint` (check only; `npm run lint:fix` fixes) ``, puis ajouter une ligne `format` : `` `cd front; npm run format:check` (check only; `npm run format` rewrites) ``. Ajouter en History : `2026-11-30 — US-003: front lint and format commands`.
- `STACK.md`, ligne « Format » du front : `Lint/format | ESLint 10 + angular-eslint 21 + typescript-eslint 8, Prettier 3 (separate) | front/eslint.config.mjs, front/.prettierrc, ADR-0001`. Ajouter en History.
- `CONVENTIONS.md`, section Front, ajouter : « Lint: `front/eslint.config.mjs` (angular-eslint recommended + template accessibility). A rule is never turned off; a rule whose fix would change behaviour is set to `warn` with the reason next to it (US-003 D3). Prettier runs with `--end-of-line auto` (Windows checkouts are CRLF). » Ajouter en History.
- `TESTING.md` : aucun changement (aucun test ajouté ou modifié).

### Non fonctionnel
- **Sécurité** : dépendances de développement uniquement, rien n'entre dans le bundle. `npm audit` n'a pas été lancé : T1 le lance après installation et signale toute vulnérabilité haute ou critique dans §6, sans la corriger dans cette US.
- **Performance** : lint sans typage, environ 60 fichiers en quelques secondes. Aucun impact sur l'exécution.
- **Observabilité** : sans objet.
- **Comportement** : seules trois modifications portent sur du code (regex ×2, paramètre inutilisé, type → interface, `let`). Le reste est de la mise en forme. Le build et les 7 tests servent de garde-fous.

### Risques
- **Diff volumineux** (environ 43 fichiers mis en forme et 6 corrigés) : relecture difficile. Parade : commits séparés (B = mise en forme seule).
- **Fins de ligne** : `--end-of-line auto` doit figurer dans **les deux** scripts Prettier ; sans lui, `format:check` est rouge sur tout poste Windows avec `autocrlf=true`. Contrepartie acceptée : Prettier ne normalise pas les fins de ligne.
- **`allowList` d'`elements-content`** : `label` est accepté sur tout élément, donc un `<button label="…">` sans `pButton` ne serait plus signalé. Limite acceptée (DA4).
- **Regex** : l'équivalence repose sur l'absence du drapeau `v` (vérifié : littéraux `/…/` sans drapeau). Le relecteur contrôle les deux lignes.
- **Mise en forme des JSON de config et i18n** (`angular.json`, `tsconfig*.json`, `fr.json`) : seuls les espaces changent. Le build et le chargement des traductions servent de contrôle (le build ne charge pas l'i18n ; vérification visuelle rapide via `npm start` recommandée).
- **Écart ESLint 10 (front) / 9 (backend)** : dette signalée dans ADR-0001, hors périmètre.
- **Dérive des jeux `recommended`** avec les mises à jour (`^`) : le verrou `package-lock.json` et `npm ci` protègent. Relancer le lint après chaque mise à jour.

### Décisions de conception (tranchées par l'utilisateur le 2026-11-30)
- **DA1 — ADR-0001** : **A, accepté** (ESLint 10, angular-eslint 21.4.0, typescript-eslint 8.74.0, @eslint/js 10.0.1, Prettier séparé sans plugin, pas de règles avec typage). Les alternatives écartées sont détaillées dans l'ADR.
- **DA2 — Mode d'installation** : **A**, `npm i -D` manuel, `eslint.config.mjs` écrit à la main, scripts `eslint .`, `angular.json` intact. Écarté : B, `ng add angular-eslint@21.4.0` (cible `ng lint` et `schematicCollections` dans `angular.json`, config CommonJS générée à retoucher).
- **DA3 — Fins de ligne** : **A**, `--end-of-line auto` dans les deux scripts Prettier, `.prettierrc` intact. Écartés : B, `front/.gitattributes` `eol=lf` (re-extraction imposée à chaque poste) ; C, rien (`format:check` rouge sous Windows).
- **DA4 — `elements-content` sur `<button pButton label>` (3 boutons)** : **A**, `allowList` incluant `label`, la règle reste en erreur et aucun template n'est modifié. Écartés : B, règle en `warn` (3 avertissements permanents) ; C, `aria-label` (modifie l'arbre d'accessibilité).

### Work Breakdown

| Task | Agent | Owns (files/globs) | After | Done when |
|------|-------|--------------------|-------|-----------|
| T1 | dev-front | `front/package.json`, `front/package-lock.json`, `front/eslint.config.mjs`, `front/.prettierignore`, `front/README.md`, `front/**` sauf `front/**/*.spec.ts` (mise en forme + corrections de lint), `docs/codebase/WORKFLOW.md`, `docs/codebase/STACK.md`, `docs/codebase/CONVENTIONS.md` | — | Procédure 1→5 suivie, en commits séparés ; `npm run lint` sort avec 0 (0 erreur), `npm run format:check` sort avec 0, `npm run build` OK, `npx ng test --watch=false` 7/7 ; aucun `*.spec.ts` dans le diff ; README conforme au plan ; résultat de `npm audit` noté en §6 |
| T2 | tester | `front/**/*.spec.ts` | T1 | Fichiers de test conformes au lint et au format (attendu : aucune modification ; sinon mise en forme ou correction limitée à la forme). Les 14 scénarios du §2 vérifiés en exécutant les commandes, avec injection **temporaire et non commitée** d'une erreur `.ts`, d'une erreur `.html` (ex. `<img src="x">` → `alt-text`), d'une erreur corrigeable automatiquement et d'un fichier mal formaté, puis `git status` propre. Résultats en §7 |

Deux tâches en deux vagues, avec les agents dev-front et tester. La limite de fichiers est levée pour US-003 (D2). Aucun nouveau test unitaire (§3).

## 6. Implementation Notes

### dev-front

**Passe 1 (T1, étapes 1 et 2 de la procédure, 2026-11-30)**

Outillage (commit A) :
- `front/package.json` : 4 `devDependencies` et 4 scripts (`lint`, `lint:fix`, `format`, `format:check`) conformes au contrat du §5. Les scripts existants ne changent pas.
- `front/package-lock.json` : verrou mis à jour par `npm i -D` (+92 paquets). `brace-expansion` a aussi été mis à jour en transitif, ce qui supprime une vulnérabilité haute.
- `front/eslint.config.mjs` (nouveau) : configuration du §5. `allowList: ['label']`, avec un commentaire d'une ligne qui explique pourquoi les valeurs par défaut ne sont pas recopiées.
- `front/.prettierignore` (nouveau) : contenu exact du §5.

Versions installées (`npm ls --depth=0`) : `angular-eslint` 21.4.0, `eslint` 10.16.0, `@eslint/js` 10.0.1, `typescript-eslint` 8.74.0, `@angular-eslint/eslint-plugin-template` 21.4.0. Environnement : Node 26.13.1, npm 11.20.0. L'installation signale que les scripts d'installation de 4 paquets ne sont pas autorisés par `allowScripts` (`@parcel/watcher`, `esbuild`, `lmdb`, `msgpackr-extract`). Ces paquets étaient déjà présents. C'est un avertissement de npm 11 ; le build passe.

Constat `allowList` : l'option **complète** les valeurs par défaut au lieu de les remplacer. Preuve : `node_modules/@angular-eslint/eslint-plugin-template/dist/rules/elements-content.js:51-54`, `new Set([...DEFAULT_SAFELIST_ATTRIBUTES, ...(allowList ?? [])])`. Il suffit donc d'écrire `['label']`.

`npm audit` : 51 vulnérabilités (2 faibles, 25 modérées, 21 hautes, 3 critiques). Sur le verrou de `HEAD` avant installation, `npm audit --package-lock-only` en donnait 52 (22 hautes). La liste des paquets hauts ou critiques est la même, moins `brace-expansion`. **Les 4 nouvelles dépendances n'ajoutent aucune vulnérabilité.** Les vulnérabilités hautes ou critiques existantes viennent de l'outillage Angular et de la chaîne de build (`@angular/*`, `vite`, `piscina`, `tar`, `undici`, `postcss`…). Elles ne sont pas corrigées ici (§5, Sécurité) ; elles relèvent d'une issue séparée.

Contrôle de la configuration (`npx eslint .`, sans correction) : 7 erreurs, soit les 10 prévues au §5 moins les 3 `elements-content` couvertes par `allowList`. Leurs fichiers et règles sont identiques au tableau du §5. Elles seront corrigées en passe 2.

Mise en forme (commit B) : `npm run format` a réécrit **43 fichiers**, comme prévu au §5. **Aucun `*.spec.ts` n'est modifié** (`git diff --name-only`). J'ai vérifié par script que chaque fichier HEAD et sa copie de travail sont identiques une fois retirés les blancs, `;`, guillemets et virgules. Quatre fichiers ont des écarts supplémentaires, tous neutres :
- `activities.routes.ts`, `users.routes.ts` : `m =>` devient `(m) =>`.
- `reset-password.component.html` : parenthèses superflues retirées autour d'une condition ternaire dans `[attr.aria-describedby]`.
- `src/index.html` : balises vides auto-fermantes (`<meta … />`, `<base … />`, `<link … />`).

Autres points à contrôler à la relecture :
- `reset-password.component.html` : `style` réparti sur plusieurs lignes et `;` final retiré dans un `style`. Deux interpolations `{{ … }} {{ … }}` sont désormais sur deux lignes ; l'espace rendu reste unique car Angular regroupe les blancs (`preserveWhitespaces` vaut false par défaut).
- `core/auth/user-role.type.ts` : le fichier tenait sur une ligne sans fin de ligne. `--end-of-line auto` n'avait donc rien à reprendre et a écrit un LF, d'où l'avertissement `LF will be replaced by CRLF` de git. L'index reste en LF, sans effet.

Vérifications :
- `npm run format:check` : exit 0, « All matched files use Prettier code style! ».
- `npm run build` : exit 0. Deux avertissements : budget initial dépassé de 17,62 kB (517,62 kB) et `dayjs` en CommonJS. Je ne les ai pas comparés à `HEAD`, mais une mise en forme ne change pas la taille du bundle compilé, donc ils sont probablement antérieurs.
- Les étapes 3 à 5 (corrections de lint, tests, README, docs) relèvent de la passe 2.

**Passe 2 (T1, étapes 3 à 5 de la procédure, 2026-11-30)**

Corrections de lint (commit C), sans changement de comportement :
- `front/src/app/core/auth/permissions.guard.ts` : `type RoutePermissionsData = {…}` devient une `interface` (correction automatique de `npm run lint:fix`, seule correction automatique).
- `front/src/app/features/auth/reset-password/reset-password.component.ts` : `let text = '';` → `let text: string;` (les 5 branches du `if/else` l'affectent avant lecture, `tsc` le vérifie au build) ; regex du caractère spécial sans `\[` ni `\/`.
- `front/src/app/services/form-validators.service.ts` : même regex, même correction.
- `front/src/app/features/profile/profile.component.ts` : `next: (updatedUser) => {` → `next: () => {`. Le commentaire existant `// this.authService.setUser(this.mergeUser(user, updatedUser));` est laissé tel quel (§5).
- Équivalence des regex vérifiée par script Node : ancienne et nouvelle regex testées sur les 65 536 unités de code UTF-16 (0 à 0xFFFF), **0 différence**.
- Aucune règle rétrogradée en `warn`, aucune désactivée, aucun `eslint-disable`. `eslint.config.mjs` n'est pas modifié en passe 2.
- `npm run lint:fix` avant corrections manuelles : 6 erreurs restantes (numéros de ligne décalés par rapport au §5 à cause de la mise en forme : `reset-password.component.ts:135,146`). Après corrections, `npm run format` ne modifie aucun fichier supplémentaire.

Vérifications (étape 4) :
- `npm run lint` : exit 0, aucune sortie (0 erreur, 0 avertissement).
- `npm run format:check` : exit 0, « All matched files use Prettier code style! » (README compris).
- `npm run build` : exit 0. Mêmes avertissements qu'en passe 1 : budget initial dépassé de 17,62 kB (517,62 kB, taille identique à la passe 1) et `dayjs` en CommonJS.
- `npx ng test --watch=false` : exit 0, 1 fichier, **7/7 tests**.
- `git status` : aucun `*.spec.ts` modifié.

README et docs (commit D) :
- `front/README.md` : réécrit en français selon le plan du §5 (présentation, prérequis, installation `npm ci`, configuration de l'API, tableau des commandes avec « modifie des fichiers ? », « Avant de livrer », lien `../docs/codebase/`). Il ne cite que des scripts de `package.json` et `npx ng test --watch=false` ; ni `ng e2e` ni `ng generate`. Il passe `format:check`.
- `docs/codebase/WORKFLOW.md` : ligne `lint` front, nouvelle ligne `format`, History. Modification demandée par le §5 approuvé par l'utilisateur (D10), conformément au protocole qui réserve ce fichier aux demandes utilisateur.
- `docs/codebase/STACK.md` : ligne « Lint/format » du front, History.
- `docs/codebase/CONVENTIONS.md` : puce « Lint » de la section Front, History.

Écarts mineurs au §5 :
- README : sortie du build écrite `dist/front/` (et non `dist/`), d'après `Output location` du build.
- README : les prérequis Node (`^20.19.0 || ^22.13.0 || >=24`) ont été recoupés avec les `engines` installés (`eslint` 10.16.0, `@angular/core` et `@angular/cli` 21).

Points pour le relecteur et le testeur :
- `STACK.md` cite des numéros de ligne de `front/package.json` (par ex. `:39` pour TypeScript) qui ont bougé avec l'ajout des 4 dépendances et 4 scripts. Je ne les ai pas corrigés, car c'est hors du texte cible du §5. À traiter si l'on souhaite.
- `npm test` (`ng test`) tourne en mode surveillance dans un terminal interactif ; le README le précise et donne `npx ng test --watch=false` pour une exécution unique.

## 7. Test Report
_(pending)_

## 8. Review Findings
_(pending)_

## 9. Decisions
- D1 · 2026-11-30 · Outil de lint front — chosen: [A] angular-eslint (TS + templates) · options: A angular-eslint / B ESLint + typescript-eslint seuls / C pas d'ESLint · asked by: business-analyst · decided by: user
- D2 · 2026-11-30 · Périmètre du reformatage et limite de fichiers — chosen: [A] tout reformater dans US-003, limite max-files 30 levée pour US-003 uniquement · options: A tout reformater + levée limite / B US séparée / C format:check limité aux fichiers conformes · asked by: business-analyst · decided by: user
- D3 · 2026-11-30 · Erreurs de lint existantes — chosen: [A] corriger sans changement de comportement, sinon règle en avertissement documentée · options: A corriger / B avertissement / C désactiver · asked by: business-analyst · decided by: user
- D4 · 2026-11-30 · Scripts lint:fix/format + README complet — chosen: [A] tout accepter · options: A tout / B README + lint + format:check seuls / C refuser · asked by: business-analyst · decided by: user
- D5 · 2026-11-30 · Étape CI — chosen: hors périmètre · options: inclure / exclure · asked by: business-analyst · decided by: user
- D6 · 2026-11-30 · DA1 ADR-0001 (ESLint 10, angular-eslint 21.4) — chosen: [A] accepter · options: A accepter / B revoir · asked by: architect · decided by: user
- D7 · 2026-11-30 · DA2 Mode d'installation — chosen: [A] npm i -D manuel, angular.json intact · options: A manuel / B ng add · asked by: architect · decided by: user
- D8 · 2026-11-30 · DA3 Fins de ligne — chosen: [A] --end-of-line auto dans les scripts Prettier · options: A --end-of-line auto / B .gitattributes LF / C rien · asked by: architect · decided by: user
- D9 · 2026-11-30 · DA4 Boutons PrimeNG (elements-content) — chosen: [A] allowList incluant label, règle en erreur · options: A allowList / B warn documenté / C aria-label · asked by: architect · decided by: user
- D10 · 2026-11-30 · Plan gate — chosen: approuver (track backend, team dev-front + tester, T1 en deux passes avec commit local intermédiaire) · options: approuver / changer track-équipe / réviser spec / réviser architecture · asked by: factory · decided by: user

## 10. Changelog
- 2026-11-30 — new-us: skeleton created
- 2026-11-30 — business-analyst: spec rédigée (14 scénarios, track backend, team dev-front + tester proposés)
- 2026-11-30 — factory: status draft → spec
- 2026-11-30 — architect: §5 Tech Design rédigé, ADR-0001 proposé, décisions DA1–DA4 en attente
- 2026-11-30 — architect: DA1–DA4 = A (utilisateur), ADR-0001 accepté, §5 finalisé
- 2026-11-30 — factory: status spec → arch
- 2026-11-30 — factory: plan gate approuvé (D10)
