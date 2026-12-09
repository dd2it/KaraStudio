# Karaoke

Application web de karaoké moderne avec synchronisation audio temps réel, animations de paroles, ambiance visuelle réactive, mode QCM et intégrations Home Assistant / Cast.

---

## Soirée : écran TV et téléphones

1. Sur la télé (ou un PC branché dessus), ouvrez **Écran TV** : un QR code s'affiche.
2. Le **premier téléphone** qui le scanne devient la télécommande. Il propose de connecter Spotify, puis revient automatiquement sur la télé.
3. Les **téléphones suivants** rejoignent la partie avec un pseudo : ils répondent aux quiz « mot caché » pendant les chansons et proposent des musiques que l'hôte accepte ou refuse. La télé affiche « À suivre » et le classement.

L'adresse utilisée dans les QR codes est `PUBLIC_ORIGIN` (Paramètres → Adresse publique), par exemple `https://karaoke.mondomaine.fr`.

## Spotify

Créez une application sur le [tableau de bord Spotify Developer](https://developer.spotify.com/dashboard), puis :

1. Ajoutez comme *Redirect URI* l'adresse affichée dans Paramètres → Spotify Connect (elle se termine par `/dev/`). Spotify exige HTTPS, ou `http://127.0.0.1` sur la machine elle-même.
2. Collez le Client ID dans les Paramètres et cliquez sur « Enregistrer la configuration serveur » : la télé et les téléphones le reçoivent automatiquement. Aucun Client Secret n'est nécessaire (PKCE).

## Installer l'appli (PWA)

Ouvrez le karaoké en HTTPS sur le téléphone, la tablette ou la télé, puis « Installer l'application » (Android, Chrome, Edge) ou Partager → « Sur l'écran d'accueil » (iPhone, iPad). L'appli s'ouvre en plein écran. Les parties, quiz et scores ne sont jamais mis en cache ; quand une nouvelle version est publiée, un bandeau propose la mise à jour sans couper la chanson en cours.

## Déployer le serveur (Windows, Linux, macOS, Raspberry Pi, Android)

Le serveur est en Node.js : il tourne partout où Node 20+ s'installe, y compris un Raspberry Pi, un NAS ou une tablette Android avec [Termux](https://termux.dev) (`pkg install nodejs`). Un iPad ne peut pas servir de serveur, mais peut l'utiliser comme écran ou télécommande.

```bash
git clone https://github.com/dd2it/KaraStudio.git
cd KaraStudio
cp .env.example .env      # puis adaptez PUBLIC_ORIGIN, SPOTIFY_CLIENT_ID…
npm ci
npm run build
npm start                 # http://<adresse-de-la-machine>:8787/dev/
```

`npm start` sert l'interface compilée et l'API sur un seul port (`PORT`, 8787 par défaut), ouvert au réseau local (`HOST=0.0.0.0`). Pour les téléphones, placez de préférence un reverse proxy HTTPS devant (Caddy, Nginx, Traefik…) : HTTPS est requis par Spotify et pour installer la PWA. Le chemin `/dev/` peut être transmis tel quel ou retiré par le proxy. Si le proxy n'est pas sur la même machine, indiquez son adresse dans `TRUST_PROXY`.

Pour le garder allumé sous Linux, un service systemd suffit :

```ini
[Service]
WorkingDirectory=/opt/KaraStudio
ExecStart=/usr/bin/npm start
Restart=on-failure
Environment=NODE_ENV=production
```

Les parties optionnelles restent séparées : transcription locale (Python, Faster-Whisper), aide IA (LM Studio ou API compatible OpenAI) et le modèle Laya (`@receptron/laya`, installé seulement si le dossier `../laya` existe).

## Stockage Nextcloud

Dans l'éditeur, choisissez **Nextcloud · WebDAV** comme destination ; la page Jouer liste les musiques de Nextcloud et de Home Assistant. Rien à installer côté Nextcloud : le serveur du karaoké parle WebDAV, le navigateur ne contacte jamais Nextcloud.

1. Dans Nextcloud : Paramètres → Sécurité → Appareils et sessions, créez un mot de passe d'application.
2. Dans Paramètres du karaoké (ou dans `.env`) : `NEXTCLOUD_URL`, `NEXTCLOUD_USER`, `NEXTCLOUD_APP_PASSWORD`, et si besoin `NEXTCLOUD_FOLDER` (défaut `Karaoke`). Redémarrez l'API après une modification manuelle du `.env`.
3. Ajoutez l'adresse utilisée aux `trusted_domains` de Nextcloud.

HTTP est accepté uniquement vers une adresse locale ou VPN ; une adresse publique en HTTP est refusée (`NEXTCLOUD_ALLOW_INSECURE_HTTP=true` pour forcer). Sans HTTPS, le mot de passe d'application circule en clair sur le réseau local : réservez cette configuration à un réseau de confiance ou au VPN. Chaque projet est stocké dans `<dossier>/<identifiant>/` avec `niveau.json` et `musique.<ext>` (20 Mio maximum).

## Domotique : Gladys, Home Assistant (MQTT)

Le serveur peut publier les événements de la soirée sur un broker MQTT (Mosquitto) : baisser les lumières au lancement d'une chanson, les rallumer à la fin, etc. Renseignez `MQTT_URL` (ex. `mqtt://192.168.1.10:1883` ou `mqtts://…`), et si besoin `MQTT_USER`, `MQTT_PASSWORD`, `MQTT_TOPIC` (préfixe, défaut `karastudio`) dans Paramètres ou dans `.env`, puis redémarrez l'API. Sans `MQTT_URL`, rien n'est publié.

Sujets `<préfixe>/<salle>/<événement>` (`<salle>` = 8 premiers caractères de l'identifiant de salle), message JSON `{ "event", "room", "at", … }` :

- `tv-paired` : une télé vient d'être liée à un téléphone hôte.
- `song-started`, `song-paused`, `song-resumed`, `song-ended` : lecture (`playing`, et `title` si connu).
- `quiz-open` : une question s'ouvre (`round`).
- `guest-joined` : un invité rejoint (`nickname`, `guests`).
- `proposal-added`, `proposal-accepted` : proposition de morceau (`title`).
- `<préfixe>/<salle>/state` (retenu) : dernier état de la salle `{ room, playing, title, lastEvent, at }` ;
  `<préfixe>/state` (retenu) reprend celui de la dernière salle active. `<salle>` est un court hachage
  de la clé de salle (la clé elle-même ne part jamais vers le broker).

Jamais publiés : jetons, clés hôte, jetons invités, réponses du quiz.

Exemple de scène Gladys : déclencheur **Message MQTT** sur le sujet `karastudio/+/song-started`, action « Allumer / régler la luminosité du salon à 20 % » ; une seconde scène sur `karastudio/+/song-ended` rallume à 100 %. Dans Home Assistant : déclencheur `mqtt` avec le même sujet.

## Mode instrumental et calage précis (Demucs, WhisperX)

Deux moteurs optionnels tournent sur la machine de l'API :

- **Isolation de voix (Demucs)** : dans l'éditeur, après avoir chargé la musique, « Retirer la voix »
  remplace le morceau par sa version instrumentale. C'est elle qui est enregistrée dans le projet.
  La piste voix seule reste en mémoire pour le calage des mots. Comptez environ 30 s par morceau
  avec un GPU NVIDIA, plusieurs minutes sans GPU.
- **WhisperX** : le calage mot à mot fait un alignement forcé des paroles connues, sans les retranscrire.
  Il n'invente aucun mot et place mieux les débuts de mots. Sans WhisperX, faster-whisper prend le relais.
  `ALIGN_ENGINE=faster-whisper` force l'ancien moteur.

Installation (environ 3 Go, PyTorch compris), puis redémarrage de l'API :

```powershell
powershell -ExecutionPolicy Bypass -File scripts/install-python-extras.ps1
```

Sous Linux ou macOS : `sh scripts/install-python-extras.sh`. Le modèle Demucs se règle avec
`DEMUCS_MODEL` (`htdemucs` par défaut ; `htdemucs_ft` est plus fin mais environ 4 fois plus lent).

## Démarrage rapide

### 1. Prérequis
- [Node.js](https://nodejs.org/) (version LTS recommandée, v18+ ou v20+).
- Python 3.10+ (optionnel, uniquement pour la transcription audio locale Faster-Whisper).

### 2. Configuration
Copiez le modèle de variables d'environnement et adaptez-le selon vos besoins :
```bash
cp .env.example .env
```

### 3. Lancement

- **Sous Windows (recommandé)** :  
  Double-cliquez sur `lancer.bat`. Le script vérifie Node.js, installe automatiquement les dépendances si nécessaire, libère les ports si besoin et démarre le serveur API et l'interface web dans votre navigateur par défaut.

- **En ligne de commande (Windows, macOS, Linux)** :
  ```bash
  # Installation des dépendances
  npm install

  # Lancement du serveur API et de l'interface avec ouverture du navigateur
  npm run dev:open
  ```

---

## Enregistrer sur le PC ou Home Assistant

Dans l'éditeur, choisissez **Mon PC** pour télécharger un ZIP avec la musique
et le JSON, ou **Home Assistant** pour envoyer les deux fichiers. L'export
**JSON seul** reste disponible. Le serveur utilise `HASS_URL` et `HASS_TOCKEN`
(ou `HASS_TOKEN`) du `.env` ; redémarrez-le après modification.

Home Assistant nécessite le composant fourni pour accepter le JSON avec l'audio.
Voir [l'installation et le choix du dossier média ou www](home-assistant/README.md).

## Lancer sous Windows

Double-cliquez sur **lancer.bat**. Le lanceur se place dans le dossier du projet,
installe les dépendances JavaScript si nécessaire, démarre l'API et l'interface,
puis ouvre le navigateur. Node.js et npm doivent être installés et accessibles
dans le PATH (utilisez une version LTS récente).

La console affiche les étapes du démarrage. Si les ports 8787 ou 5173 sont
déjà utilisés, le choix **1** arrête les serveurs identifiés comme appartenant
à ce projet, puis relance l'ensemble. Le choix **2** annule sans rien arrêter.
Un programme étranger ou un ancien lancement impossible à identifier bloque
le redémarrage automatique ; aucun processus existant n'est arrêté sans choix.
Le navigateur utilise toujours la même adresse locale pour conserver les préférences.
L'interface ne bascule pas silencieusement sur un autre port. LM Studio se lance
séparément si vous souhaitez utiliser l'aide IA.

Gardez la fenêtre ouverte pendant l'utilisation. Appuyez sur **Ctrl+C** pour
arrêter les services et confirmez l'arrêt si Windows le demande.
Si un service s'arrête, l'autre est arrêté également.

Le lanceur ne configure pas le moteur de transcription. La configuration
existante dans `.env` reste utilisée. Par défaut, la transcription locale attend
Python dans `.venv-local\Scripts\python.exe` et les dépendances de
`transcribe_local.py`. Le fournisseur `openai` nécessite `OPENAI_API_KEY`.
L'interface redirige les appels API vers le port **8787** ; conservez ce port
pour l'API sauf si vous adaptez aussi `vite.config.js`.

## Commandes utiles

Dans Paramètres → Paramètres expérimentaux, « Remonter les erreurs au serveur
local » active un diagnostic opt-in pour les adresses locales seulement. Les
erreurs JavaScript, promesses non gérées et échecs IA sont remontés avec des
champs techniques filtrés, jamais leurs messages bruts ni les contenus du
morceau. Les rapports sont visibles dans la console API et conservés en mémoire
pendant une heure, au maximum cent entrées ; aucun fichier de télémétrie n'est
créé. Le navigateur limite les envois à dix par minute et déduplique les erreurs.
Le serveur local expose `GET /api/browser-errors` pour le diagnostic, avec accès
limité aux requêtes locales. Désactiver l'option arrête les nouveaux envois sans
effacer les rapports déjà reçus ; un redémarrage du serveur efface ces rapports.

La transcription locale conserve tout l’audio : le filtre de détection de parole
peut supprimer des passages chantés. Pour un enregistrement parlé, vous pouvez
le réactiver avec `LOCAL_WHISPER_VAD=true` dans `.env`, puis redémarrer l’API.
Vérifiez les paroles et leur calage avant d’utiliser le JSON généré.

- `npm run dev:open` : démarrer les deux services et ouvrir le navigateur.
- `npm run dev` : démarrer les deux services sans ouvrir le navigateur.
- `npm run build` : générer l'interface dans `dist`.
- `npm run lint` : vérifier le code JavaScript.
- `npm test` : vérifier les paroles, le calage, les effets, les QCM et le cycle de vie audio.

Après une modification des dépendances, exécutez `npm ci` pour les réinstaller.

## Ambiance Concert

Les parcours « Jouer » et « Tester le Jeu » partagent une scène avec halos,
faisceaux et particules réactifs au fichier audio. Cliquez sur Lecture pour
démarrer : aucun microphone n'est utilisé. Le plein écran est accessible en
haut à droite ; Échap permet d'en sortir. Sans Web Audio, le fond reste statique.
La préférence système de réduction des animations désactive les mouvements et
les confettis, y compris lorsqu'elle change pendant une partie.

Dans l'éditeur, sélectionnez un mot puis choisissez Saut, Vague, Néon,
Pulsation, Élastique ou Balancement. Réglez la durée (0,2 à 3 secondes), puis
choisissez une boucle ou un instant depuis le début de la phrase et cliquez
sur « Appliquer l'effet ». « Caler l'effet maintenant » (C hors du champ)
utilise la position audio courante. Choisissez « Mot ou mots sélectionnés » ou
« Toute la phrase » dans Animation texte. Le texte s’édite sans balises ; les
passages soulignés et colorés portent C (animation) ou V (mot caché).
L’aperçu reste en haut du panneau sur ordinateur. Survolez un passage (ou
ciblez-le au clavier) pour voir son code au-dessus ; cliquez pour le sélectionner
avant de presser C ou V, hors des champs de saisie. Le code brut reste accessible
dans « Code de la phrase · avancé ». Exportez le JSON pour conserver les réglages.

Les nouveaux codes acceptent une durée : `*pulse/1.20:mot*` en boucle,
`*saut@1.20/0.80:mot*` pour un saut de 0,80 seconde à 1,20 seconde dans la phrase.
Les anciens codes restent compatibles et utilisent 0,80 seconde par défaut.
Les animations des paroles suivent la position audio, même en pause ou après
un retour arrière. Le catalogue des thèmes est préparé avec le thème `concert` ;
le choix de plusieurs thèmes n'est pas encore exposé dans les paramètres.

## Créer et éditer un karaoké

Le panneau « Éditeur de Jeu » permet de modifier le texte sans changer les
repères. Entrée, `\n` et `/n` créent un retour à la ligne dans la même phrase.
Sélectionnez du texte et utilisez les boutons pour colorer, mettre en gras ou
animer des mots. Les codes sont conservés dans le JSON :

- `&crouge&r`, `&#55ffffcyan&r` : couleurs, puis retour au style de la phrase.
- `**gras**`, `*italique*` : mise en forme.
- `*saut:mot*`, `*vague:mot*`, `*flash:mot*` : animation en boucle.
- `*saut@1.20:mot*` : saut à 1,20 seconde après le début de la phrase.
- `*cache:secret*` : mot caché ; le bouton « Mot manquant » active automatiquement
  le mode QCM. Plusieurs mots ou groupes peuvent être cachés dans une phrase.
- `*cache@1.20/2.00:secret*` : question à 1,20 seconde dans la phrase, avec coupure
  du son pendant 2 secondes au maximum.
- `*cache@1.20/0.00:secret*` : pause à ce repère, puis reprise manuelle par Espace.

La liste « Mots cachés » associe à chaque mot son repère, son comportement et
ses mauvaises réponses. Sélectionnez une entrée, lancez la musique puis appuyez
sur **V** hors des champs de saisie pour poser son repère. Le bouton « Caler… »
fait la même chose ; le repère peut aussi être corrigé en secondes.
Choisissez **0 — Pause manuelle (Espace)** pour arrêter réellement la musique.
Répondre au QCM ne relance pas cette pause : appuyez ensuite sur Espace ou Lecture.
Reprendre sans répondre passe la question sans point. Les réglages sont exportés
dans le JSON. Pour plusieurs mots dans une phrase, posez un repère distinct sur
chacun avant de tester ou d’exporter. Les anciens niveaux à un seul mot gardent
leur déclenchement avant la fin de la phrase tant qu’aucun repère V n’est posé.

Pour enregistrer un saut, sélectionnez le mot dans le champ de texte, lancez
la musique, puis cliquez sur « Caler l’effet maintenant » au moment voulu.
La touche C fait la même chose lorsque le curseur est hors d’un champ de saisie.
Exportez ensuite le JSON pour conserver les modifications.

Dans « Créer / Éditer », chargez la musique et les paroles. Pendant le calage,
appuyez sur **Espace au premier mot de la première phrase**, puis au premier
mot de chaque phrase suivante. La phrase en cours reste au centre ; la suivante
apparaît dessous. Après la dernière phrase, appuyez une dernière fois pour terminer.
L’export prend le nom du fichier audio : enregistrez le JSON avec sa musique.

Si la phrase chantée correspond déjà à la deuxième ligne affichée, les repères
ont peut-être été pris en fin de phrase. Chargez le JSON dans l’éditeur, ouvrez
« Les paroles ont une phrase de retard ? », indiquez le début réel du chant en
secondes, puis appliquez la correction une seule fois. Vérifiez avec « Tester le Jeu »
avant d’exporter.

---

## Licence

L'effet « verre liquide » réutilise [liquid-glass-webgpu](liquid-glass-webgpu-main/) (licence MIT, © arya3d), dont la licence est conservée dans son dossier.

Ce projet est distribué sous licence **GNU Affero General Public License v3.0 (AGPL-3.0)**. Consultez le fichier `LICENSE` pour plus de détails.

