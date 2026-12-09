# karaoke-react

Stack : React 19 + Vite 8 (frontend, `src/`), Node.js ESM + Express 5 (API, `server.mjs`,
`runApi.mjs`, services `*.mjs` à la racine), npm. Tests : `npm test` ; lint : `npm run lint` ;
build : `npm run build`.

## Équipe d'agents

Les sous-agents sont définis dans `.claude/agents/` :

- **architecte** : analyse l'existant et propose structure + plan numéroté, sans écrire de code.
- **dev-backend** : API Express, services `.mjs`, logique métier, avec tests `node:test`.
- **dev-frontend** : composants React, intégration API, accessibilité et états d'interface.
- **testeur** : lance `npm test` / lint / build, corrige la cause réelle des échecs.
- **relecteur** : relit `git diff` (Critique / À corriger / Suggestion), ne modifie rien.
- **deepseek** : délègue une tâche à DeepSeek Harness (`dsh`, profil `headless`) via OpenRouter.

Flux par défaut pour une nouvelle fonctionnalité :
architecte → dev-backend / dev-frontend → testeur → relecteur.

Quand utiliser **deepseek** : second avis sur une conception ou un correctif, relecture
indépendante par un autre modèle, ou tâche simple déléguée à moindre coût. En lecture seule
par défaut ; implémentation uniquement sur demande explicite (dans un worktree isolé).

Règle : la clé OpenRouter (`OPENROUTER_API_KEY`) ne va **jamais** dans le dépôt, ni dans un
fichier du projet, ni dans une sortie. Elle vit dans l'environnement ou le magasin
d'identifiants de dsh.
