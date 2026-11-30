# Front — intranet CMDH

Application web de l'intranet CMDH, écrite en Angular 21 (composants autonomes), avec PrimeNG pour
les composants d'interface, Tailwind CSS pour la mise en page et ngx-translate pour les textes.

## Prérequis

- Node.js `^20.19.0 || ^22.13.0 || >=24` (versions acceptées à la fois par Angular 21 et ESLint 10).
- npm 10 (le projet déclare `npm@10.8.2` dans `package.json`).
- L'API backend démarrée : voir [`../backend`](../backend).

## Installation

```bash
cd front
npm ci
```

`npm ci` installe exactement les versions du fichier `package-lock.json`.

## Configuration de l'API

L'URL de l'API est définie dans `src/environments/` :

| Fichier                                      | Utilisé par                                  | `apiUrl`                    |
| -------------------------------------------- | -------------------------------------------- | --------------------------- |
| `src/environments/environment.ts`            | `npm start`, `npm run watch`, `npm test`     | `http://localhost:3000/api` |
| `src/environments/environment.production.ts` | `npm run build` (configuration `production`) | `/api`                      |

Lors de `npm run build`, `environment.production.ts` remplace `environment.ts` (`fileReplacements`
dans `angular.json`). Pour pointer vers une autre API, modifiez `apiUrl` dans le fichier concerné.

## Commandes

Toutes les commandes se lancent dans le dossier `front/`.

| Commande                    | Effet                                                                                               | Modifie des fichiers ?          |
| --------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------- |
| `npm start`                 | Serveur de développement sur http://localhost:4200, rechargé à chaque modification                  | Non                             |
| `npm run build`             | Build de production                                                                                 | Oui, écrit dans `dist/front/`   |
| `npm run watch`             | Build de développement, relancé à chaque modification                                               | Oui, écrit dans `dist/front/`   |
| `npm test`                  | Tests unitaires (Vitest) en mode surveillance                                                       | Non                             |
| `npx ng test --watch=false` | Tests unitaires, une seule exécution                                                                | Non                             |
| `npm run lint`              | Vérifie le code `.ts` et les templates `.html` avec ESLint ; code de sortie non nul en cas d'erreur | Non                             |
| `npm run lint:fix`          | Corrige automatiquement ce qu'ESLint sait corriger                                                  | Oui, les fichiers source        |
| `npm run format:check`      | Vérifie que les fichiers respectent la configuration Prettier (`.prettierrc`)                       | Non                             |
| `npm run format`            | Réécrit les fichiers selon la configuration Prettier                                                | Oui, les fichiers non conformes |

Les règles de lint sont dans `eslint.config.mjs`. Les commandes Prettier conservent les fins de
ligne de chaque fichier (`--end-of-line auto`), car les copies de travail Windows sont en CRLF.

## Avant de livrer

```bash
npm run lint
npm run format:check
npm run build
npx ng test --watch=false
```

Les quatre commandes doivent réussir.

## Documentation

L'architecture, les conventions et la stratégie de test du projet sont décrites dans
[`../docs/codebase/`](../docs/codebase/).
