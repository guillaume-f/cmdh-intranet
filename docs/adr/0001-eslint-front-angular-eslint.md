# ADR-0001: ESLint côté front avec angular-eslint (ESLint 10, sans plugin Prettier)

- **Status**: accepted
- **Date**: 2026-11-30
- **Deciders**: user (D1 de US-003 : choix d'angular-eslint ; DA1 de US-003 §5 : acceptation de cet ADR le 2026-11-30) · architect (proposition des versions, de l'intégration Prettier et des jeux de règles)
- **Related US**: US-003

## Context

Le front (`front/`, Angular 21 — `@angular/core` 21.2.7 et `@angular/cli` 21.2.6 installés, TypeScript 5.9.3) n'a aucun outil d'analyse statique : seul Prettier 3.8.1 est présent (`front/package.json`). US-003 exige une commande `npm run lint` qui vérifie les `.ts` **et** les templates `.html` (R1). L'utilisateur a choisi angular-eslint (D1). Il reste à fixer : les paquets exacts et leurs versions, la version majeure d'ESLint, la place de Prettier par rapport à ESLint et les jeux de règles.

Le backend utilise ESLint 9.39.4 + `typescript-eslint` 8.59.3 + `eslint-plugin-prettier` (Prettier exécuté comme règle ESLint) et `recommendedTypeChecked` (`backend/eslint.config.mjs`).

Faits vérifiés sur le registre npm le 2026-11-30 (`npm view`) :
- `angular-eslint` : dernière 21.x = **21.4.0** (`latest` = 22.8.0, destiné à Angular 22). Pairs de 21.4.0 : `eslint ^8.57.0 || ^9.0.0 || ^10.0.0`, `typescript-eslint ^8.0.0`, `@angular/cli >= 21.0.0 < 22.0.0`, `typescript *`. Embarque `@angular-eslint/{builder,schematics,eslint-plugin,eslint-plugin-template,template-parser}` 21.4.0.
- `eslint` : `latest` = **10.16.0** (moteur Node `^20.19.0 || ^22.13.0 || >=24`) ; `maintenance` = 9.39.5. **L'installation d'`eslint@9.39.5` affiche `npm warn deprecated … This version is no longer supported`.**
- `@eslint/js` : `latest` = **10.0.1**.
- `typescript-eslint` : `latest` = **8.74.0**, pairs `eslint ^8.57.0 || ^9.0.0 || ^10.0.0`, `typescript >=4.8.4 <6.1.0` (compatible TS 5.9.3).
- Angular 21 exige Node `^20.19.0 || ^22.12.0 || >=24.0.0` : l'intersection avec ESLint 10 est `^20.19.0 || ^22.13.0 || >=24`.

Essai à blanc (dossier temporaire hors dépôt, supprimé ensuite ; aucun fichier du dépôt modifié) avec ces versions et la configuration décidée ci-dessous, lancé sur `front/` : **10 erreurs, 0 avertissement**, aucune sur le fichier de test, aucune erreur de mise en forme (alors que 43 fichiers ne respectent pas Prettier) — ce qui confirme que les jeux de règles retenus ne contiennent pas de règles de mise en forme en conflit avec Prettier.

## Decision

1. Ajouter à `front/package.json` (`devDependencies` uniquement, rien dans le bundle) :

   | Paquet | Version | Rôle |
   |--------|---------|------|
   | `angular-eslint` | `^21.4.0` | règles Angular TS + templates, parseur de templates, processeur de templates inline |
   | `eslint` | `^10.16.0` | moteur |
   | `@eslint/js` | `^10.0.1` | `eslint.configs.recommended` (importé explicitement par la config) |
   | `typescript-eslint` | `^8.74.0` | parseur + règles TypeScript |

   Le `^` suit l'usage du fichier ; `angular-eslint` reste ainsi dans la majeure 21, alignée sur Angular 21. Le verrou reste `front/package-lock.json` (`npm ci`). À la montée vers Angular 22, `angular-eslint` doit passer en 22 en même temps.
2. **ESLint 10**, pas 9 : la 9 est signalée comme non supportée à l'installation. Le backend reste en 9 (hors périmètre de US-003). L'écart est assumé et signalé comme dette.
3. **Prettier reste un outil séparé** (`format` / `format:check`), sans `eslint-plugin-prettier` ni `eslint-config-prettier` : les jeux retenus ne contiennent aucune règle de mise en forme (vérifié par l'essai). On évite ainsi deux dépendances et un double signalement.
4. Jeux de règles : `eslint.configs.recommended`, `tseslint.configs.recommended`, `tseslint.configs.stylistic`, `angular.configs.tsRecommended` pour `**/*.ts` (avec `angular.processInlineTemplates`) ; `angular.configs.templateRecommended` et `angular.configs.templateAccessibility` pour `**/*.html`. Ce sont les jeux générés par défaut par angular-eslint. **Pas de règles avec typage** (`recommendedTypeChecked`).

## Alternatives Considered

- **ESLint 9.39.x (aligné sur le backend)** : même version des deux côtés, mais elle est en fin de vie (avertissement `deprecated` constaté). Écartée.
- **`eslint-plugin-prettier` comme au backend** : un seul outil à lancer, mais Prettier serait vérifié deux fois (`lint` et `format:check`), le lint serait plus lent et chaque fichier mal formaté produirait une erreur de lint. Cela demande aussi deux dépendances de plus. Écartée, puisque US-003 sépare explicitement `lint` et `format:check`.
- **`recommendedTypeChecked` (aligné sur le backend)** : contrôle plus poussé (`no-floating-promises`, `no-unsafe-*`), mais il faut configurer `parserOptions.projectService` sur trois `tsconfig`, le lint est plus lent, et le volume d'erreurs sur le code existant n'a pas été mesuré, avec un risque de nombreux avertissements par D3. Écartée pour US-003. Elle pourra être introduite dans une US ultérieure.
- **ESLint + typescript-eslint sans angular-eslint / pas d'ESLint** : écartées par l'utilisateur (D1).

## Consequences

- Positives : `npm run lint` couvre TS et templates ; aucune dépendance de production ajoutée ; Prettier reste la seule référence de format (`front/.prettierrc` inchangé).
- Négatives : les versions d'ESLint diffèrent entre front (10) et backend (9) ; le paquet parapluie `angular-eslint` installe aussi `builder` et `schematics`, inutilisés si le lint passe par `eslint .` ; une mise à jour mineure d'`angular-eslint` ou de `typescript-eslint` peut ajouter des règles aux jeux `recommended`, d'où la nécessité d'un `npm run lint` après chaque mise à jour.
- Suivi : (1) faire passer le backend en ESLint 10 (issue séparée) ; (2) évaluer les règles avec typage côté front ; (3) monter `angular-eslint` avec chaque version majeure d'Angular.
- Non vérifié : `npm audit` des nouveaux paquets ; la résolution de l'installation dans l'arbre réel de `front/` (l'essai a été fait dans un dossier isolé).

## References

- US-003 §1 R1, §9 D1 ; `docs/us/US-003-outillage-front-eslint-format-coherent-readme.md` §5 (DA1–DA4 = A : installation manuelle sans `ng add`, Prettier avec `--end-of-line auto`, `allowList` avec `label` pour `elements-content`).
- `backend/eslint.config.mjs` (configuration de référence du backend).
- https://github.com/angular-eslint/angular-eslint · https://eslint.org/version-support · https://typescript-eslint.io/
