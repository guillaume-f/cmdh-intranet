# ADR-0002: Code d'erreur métier dans le corps des réponses 4xx de l'API

- **Status**: accepted
- **Date**: 2026-11-30
- **Deciders**: user (via D22 de US-004) · architect (proposition)
- **Related US**: US-004

## Context

Jusqu'ici, le front ne distingue les erreurs de l'API que par le statut HTTP. Les refus métier sont tous des `400` dont seul le texte `message` (anglais, libre) change (`backend/src/activities/activities.service.ts`, ex. « A past activity cannot be modified. »). Le filtre global renvoie tel quel le corps d'une `HttpException` 4xx et y ajoute `path` et `timestamp` (`backend/src/logging/all-exceptions.filter.ts`, `buildResponseBody`).

US-004 demande au front d'afficher un message précis pour **un** refus `400` donné (R13 : « impossible de repasser en brouillon… ») et de laisser les autres `400` du même appel (« activité passée », statut invalide) sans changement. La spec impose le statut `400` (R10, D10). Il faut donc un discriminant stable, lisible par le front, qui ne dépende pas d'un texte destiné aux humains. C'est le premier cas ; la même convention servira aux refus suivants, d'où un ADR.

## Decision

Un refus métier que le front doit reconnaître porte un champ `code` dans le corps de la réponse, à côté des champs Nest habituels :

```json
{ "statusCode": 400, "error": "Bad Request", "message": "<texte anglais>", "code": "ACTIVITY_HAS_PARTICIPATIONS", "path": "...", "timestamp": "..." }
```

- `code` : chaîne `UPPER_SNAKE_CASE`, stable, préfixée par le domaine (`ACTIVITY_…`). Le `message` reste libre et peut changer ; le `code` ne change pas sans migration du front.
- Côté back : les codes d'un domaine sont déclarés dans un seul fichier de constantes du module (`backend/src/activities/activity-errors.ts` pour US-004). L'exception est construite avec un objet : `new BadRequestException({ statusCode: 400, error: 'Bad Request', message, code })`. Aucun changement du filtre global : il recopie déjà les champs de l'objet.
- Côté front : les codes sont recopiés dans `repositories/<domaine>/` (pas de code partagé entre les deux projets) et lus via `HttpErrorResponse.error.code`.
- Les erreurs sans `code` gardent leur comportement actuel. Le code n'est ajouté qu'aux refus que le front doit distinguer.

## Alternatives Considered

- **Comparer le texte `message`** — rien à changer côté back ; mais couple le front à un texte anglais destiné aux logs, cassé par toute reformulation. Rejeté.
- **Statut HTTP distinct (`409 Conflict`)** — sémantique HTTP correcte pour R10 ; mais contredit la spec (`400`, D10) et ne passe pas à l'échelle (plusieurs refus métier distincts sur un même appel). Rejeté.
- **Format RFC 9457 `application/problem+json` (`type`, `title`, `detail`)** — standard ; mais change la forme de toutes les erreurs, demande de toucher le filtre global et tous les consommateurs. Disproportionné pour le besoin. Reste possible plus tard : `code` se transpose en `type`.

## Consequences

- Le front peut cibler un refus précis sans dépendre du texte ; les autres erreurs ne changent pas.
- Aucune dépendance ajoutée, aucun changement du filtre global ni du contrat des erreurs existantes.
- Les codes sont dupliqués entre `backend/` et `front/` (pas de code partagé, `ARCHITECTURE.md`). Une divergence se détecte par les tests des deux côtés (même chaîne attendue).
- `docs/codebase/CONVENTIONS.md` (Backend et Front) porte la règle « refus métier reconnaissable par le front → champ `code` ».

## References

- US-004 §5 (contrat C3), R10, R13, D10, D13.
- `backend/src/logging/all-exceptions.filter.ts` (`buildResponseBody`).
