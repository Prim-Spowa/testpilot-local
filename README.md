# TestPilot local

> Générateur et réparateur de tests **Jasmine**, **Cypress** et **JUnit 5**, piloté par un modèle de langage qui tourne **sur ta machine** (Ollama).

TestPilot lit un composant ou un service **Angular**, ou un contrôleur ou un service **Spring Boot**, demande à un modèle local d'écrire le fichier de test correspondant, **lance ce test**, et s'il échoue, renvoie l'erreur au modèle pour qu'il **corrige le test**, jusqu'à ce qu'il passe au vert ou qu'un nombre maximal de tentatives soit atteint.

Aucun code ne quitte ton poste : pas de clé d'API, pas de service cloud, compatible avec un code client confidentiel.

---

## Sommaire

1. [Ce que fait l'outil](#ce-que-fait-loutil)
2. [Comment ça marche](#comment-ça-marche)
3. [Installation](#installation)
4. [Démarrage rapide](#démarrage-rapide)
5. [Les commandes](#les-commandes)
6. [Configuration](#configuration)
7. [Où sont écrits les tests](#où-sont-écrits-les-tests)
8. [Choisir un modèle](#choisir-un-modèle)
9. [Garde-fous](#garde-fous)
10. [Limites connues](#limites-connues)
11. [Architecture du code](#architecture-du-code)
12. [Développer sur TestPilot](#développer-sur-testpilot)
13. [Feuille de route](#feuille-de-route)

---

## Ce que fait l'outil

| Fichier source | Détecté grâce à | Tests générés |
|---|---|---|
| Composant Angular (`*.component.ts`) | `@Component(...)` | Jasmine + TestBed (par défaut) ou Cypress component testing |
| Service Angular | `@Injectable(...)` | Jasmine + TestBed |
| Contrôleur Spring Boot | `@RestController` / `@Controller` | JUnit 5 + `@WebMvcTest` + MockMvc + AssertJ |
| Service Spring | `@Service` / `@Component` | JUnit 5 + Mockito (`@Mock`, `@InjectMocks`) |

En pratique, l'outil :

- **analyse** le fichier (nature, nom de classe, sélecteur Angular, package Java) ;
- **joint automatiquement** le template HTML du composant (`templateUrl`) et, sur demande, d'autres fichiers utiles (DTO, modèles, interfaces) ;
- **génère** le test avec des règles adaptées à chaque framework (doublures `jasmine.createSpyObj`, `cy.mount`, `@MockitoBean`, nommage des méthodes…) ;
- **place** le fichier au bon endroit selon les conventions Angular CLI et Maven/Gradle ;
- **exécute** le test avec ta vraie commande de projet (`ng test`, `cypress run`, `mvn test`, `gradlew test`) ;
- **répare** le test en boucle à partir de la sortie d'erreur réelle ;
- **archive** chaque version intermédiaire dans `.testpilot/history/` pour que tu puisses comparer ou revenir en arrière.

## Comment ça marche

```
          ┌────────────────────┐
source ──▶│ 1. Analyse         │  @Component ? @RestController ? package, sélecteur…
          └─────────┬──────────┘
                    ▼
          ┌────────────────────┐
          │ 2. Génération      │  prompt (règles du framework + source + template)
          │    via Ollama      │  ──▶ modèle local ──▶ bloc de code extrait
          └─────────┬──────────┘
                    ▼
          ┌────────────────────┐
          │ 3. Exécution       │  ng test / cypress run / mvn test
          └─────────┬──────────┘
              vert? │
         ┌── oui ───┴─── non ──┐
         ▼                     ▼
       Terminé       ┌────────────────────┐
                     │ 4. Réparation      │  prompt (source + test + fin de la sortie d'erreur)
                     │    via Ollama      │  l'ancienne version est archivée
                     └─────────┬──────────┘
                               └──▶ retour à l'étape 3 (max N fois)
```

Le modèle reçoit à chaque réparation **le code source, le test actuel et la fin de la sortie d'erreur** (nettoyée des codes couleur et limitée à 6 000 caractères), avec la consigne de corriger le *test* pour qu'il reflète le comportement réel du code, et non l'inverse.

## Installation

### Prérequis

- **Node.js 20 ou plus récent**
- **[Ollama](https://ollama.com)** installé et lancé (`ollama serve`, ou l'application de bureau)
- Un modèle orienté code, par exemple :

```bash
ollama pull qwen2.5-coder:7b
```

- Dans le projet à tester, l'outillage habituel : Angular CLI + Karma/Chrome headless pour Jasmine, Cypress pour les tests de composants, Maven ou Gradle pour JUnit.

### Installer TestPilot

Depuis le dépôt :

```bash
git clone https://github.com/<ton-compte>/testpilot-local.git
cd testpilot-local
npm install
npm run build
npm link        # rend la commande `testpilot` disponible partout
```

Vérification :

```bash
testpilot --version
```

## Démarrage rapide

Dans ton projet Angular ou Spring Boot :

```bash
# 1. Vérifier qu'Ollama, le modèle et les commandes sont prêts
testpilot doctor

# 2. Générer un test Jasmine pour un composant, puis le réparer jusqu'au vert
testpilot pilot src/app/user-card/user-card.component.ts

# 3. Même chose pour un contrôleur Spring Boot (JUnit 5)
testpilot pilot src/main/java/com/example/tickets/TicketController.java
```

Exemple de sortie :

```
→ UserCardComponent (angular-component) → test jasmine avec qwen2.5-coder:7b
✓ Test écrit : src/app/user-card/user-card.component.spec.ts

▶ Exécution : npx ng test --watch=false --browsers=ChromeHeadless --include src/app/user-card/user-card.component.spec.ts
  ✗ échec
🔧 Réparation 1/3 demandée à qwen2.5-coder:7b…

▶ Exécution (après réparation 1) : …
  ✓ au vert

✓ Tests au vert après 1 réparation(s) : src/app/user-card/user-card.component.spec.ts
```

Le dossier [`examples/`](examples) contient un composant Angular et un contrôleur Spring Boot pour essayer l'outil.

## Les commandes

### `testpilot init`
Crée un fichier `testpilot.config.json` dans le dossier courant avec les valeurs par défaut, à ajuster ensuite.

### `testpilot doctor`
Vérifie que le serveur Ollama répond, que le modèle configuré est installé, et affiche les commandes de test qui seront utilisées. Code de sortie `1` si quelque chose manque, avec la commande à lancer pour corriger.

### `testpilot generate <source>`
Génère uniquement le fichier de test, sans l'exécuter.

```bash
testpilot generate src/app/user-card/user-card.component.ts --target cypress
testpilot generate src/app/user-card/user-card.component.ts --dry-run   # affiche sans écrire
```

Refuse d'écraser un test existant, sauf avec `--force`.

### `testpilot run <test>`
Lance un fichier de test avec la commande configurée et affiche le résultat. Le framework est déduit du nom (`.spec.ts` → Jasmine, `.cy.ts` → Cypress, `.java` → JUnit).

### `testpilot fix <test> --source <source>`
Prend un test **existant** (écrit à la main ou généré plus tôt) et lance la boucle exécuter → réparer → réexécuter.

```bash
testpilot fix src/app/user-card/user-card.component.spec.ts \
  --source src/app/user-card/user-card.component.ts --attempts 5
```

### `testpilot pilot <source>`
`generate` puis `fix` en une seule commande : c'est le mode « autopilote ».

### Options

| Option | Rôle | Défaut |
|---|---|---|
| `-t, --target` | `jasmine`, `cypress` ou `junit` | `jasmine` pour Angular, `junit` pour Java |
| `-o, --out` | Chemin du fichier de test | convention du framework |
| `-m, --model` | Modèle Ollama | `qwen2.5-coder:7b` |
| `-s, --source` | Fichier source (pour `fix`) | — |
| `-a, --attempts` | Nombre maximal de réparations | `3` |
| `-c, --context` | Fichiers à joindre au prompt, séparés par des virgules | — |
| `-f, --force` | Écrase un test existant | non |
| `--dry-run` | Affiche le test sans l'écrire | non |
| `-q, --quiet` | Masque la sortie des tests en direct | non |

Astuce : `--context` améliore beaucoup la qualité quand le code dépend de types définis ailleurs.

```bash
testpilot pilot src/main/java/com/example/tickets/TicketController.java \
  --context src/main/java/com/example/tickets/Ticket.java,src/main/java/com/example/tickets/TicketService.java
```

## Configuration

`testpilot.config.json`, à la racine du projet testé (le dossier contenant `package.json`, `angular.json`, `pom.xml` ou `build.gradle`) :

```json
{
  "ollamaUrl": "http://localhost:11434",
  "model": "qwen2.5-coder:7b",
  "temperature": 0.2,
  "maxRepairAttempts": 3,
  "requestTimeoutMs": 180000,
  "runTimeoutMs": 600000,
  "commands": {
    "jasmine": "npx ng test --watch=false --browsers=ChromeHeadless --include {test}",
    "cypress": "npx cypress run --component --spec {test}",
    "junit": "mvn -q test -Dtest={testClass}"
  }
}
```

- `{test}` est remplacé par le chemin du test relatif à la racine du projet ;
- `{testClass}` par le nom de la classe de test (`TicketControllerTest`) ;
- sans `pom.xml` mais avec `gradlew`, la commande JUnit par défaut devient `./gradlew test --tests {testClass}`.

Ordre de priorité : valeurs par défaut < fichier de configuration < variables d'environnement < options de la ligne de commande.

| Variable d'environnement | Effet |
|---|---|
| `TESTPILOT_MODEL` | Remplace le modèle |
| `OLLAMA_HOST` | Adresse du serveur Ollama (`127.0.0.1:11434` ou URL complète) |

Les commandes sont lancées avec `CI=true` et `FORCE_COLOR=0` pour obtenir une sortie non interactive et lisible par le modèle.

Pense à ajouter `.testpilot/` à ton `.gitignore`.

## Où sont écrits les tests

| Cible | Emplacement |
|---|---|
| Jasmine | à côté du fichier : `user-card.component.ts` → `user-card.component.spec.ts` |
| Cypress | `cypress/component/user-card.component.cy.ts` à la racine du projet |
| JUnit | miroir de `src/main/java` dans `src/test/java` : `…/tickets/TicketControllerTest.java` |

`--out` permet toujours de choisir un autre emplacement.

## Choisir un modèle

Tout modèle Ollama fonctionne ; les modèles spécialisés en code donnent de bien meilleurs résultats.

| Modèle | Taille | Quand l'utiliser |
|---|---|---|
| `qwen2.5-coder:7b` | ~4,7 Go | Bon compromis sur un portable avec 16 Go de RAM (défaut) |
| `qwen2.5-coder:14b` | ~9 Go | Meilleure qualité si la machine le permet |
| `qwen2.5-coder:1.5b` | ~1 Go | Machine modeste, pour des composants simples |

Une température basse (0,1 à 0,3) rend les sorties plus stables d'une exécution à l'autre.

## Garde-fous

- **Le code source n'est jamais modifié** : seuls les fichiers de test sont écrits.
- **Aucun écrasement silencieux** : `generate` refuse un test existant sans `--force`.
- **Historique** : chaque version d'un test remplacée pendant une réparation est copiée dans `.testpilot/history/`, horodatée.
- **Réponse vérifiée** : si le modèle répond du texte au lieu d'un test (pas de `describe`/`it` ou pas de `@Test`), rien n'est écrit et le test précédent est conservé.
- **Nombre de tentatives borné** et **délais** sur les requêtes au modèle comme sur l'exécution des tests.
- **100 % local** : la seule connexion réseau est celle vers le serveur Ollama configuré.

## Limites connues

- La détection repose sur les annotations/décorateurs, pas sur une analyse syntaxique complète : un fichier contenant plusieurs classes n'est traité qu'au niveau de la première classe exportée.
- Un test « vert » n'est pas forcément un *bon* test : relis les assertions, surtout après plusieurs réparations. Le modèle peut affaiblir une assertion pour la faire passer malgré la consigne.
- Les petits modèles inventent parfois des imports ; joindre les fichiers liés avec `--context` réduit fortement ce problème.
- Les tests Cypress de bout en bout (`cypress/e2e`, navigation entre pages) ne sont pas encore générés : seulement les tests de composants.

## Architecture du code

```
src/
├── cli.ts       Point d'entrée : lecture des arguments, commandes init/doctor/generate/run/fix/pilot
├── config.ts    Chargement et fusion de la configuration (défauts, fichier, env, options)
├── detect.ts    Analyse du fichier source, choix du framework, chemin du test, racine du projet
├── prompts.ts   Prompt système, prompts de génération et de réparation, nettoyage de la sortie d'erreur
├── ollama.ts    Client HTTP de l'API Ollama (/api/generate, /api/tags) avec délais et erreurs lisibles
├── extract.ts   Extraction du bloc de code dans la réponse du modèle et contrôle qu'il s'agit d'un test
├── runner.ts    Exécution des commandes de test dans un shell, capture de la sortie et du code de retour
├── pilot.ts     Orchestration : generateTest() et la boucle repairLoop()
└── types.ts     Types partagés (SourceInfo, TestPilotConfig, LanguageModel, TestRunner…)
```

Le modèle et l'exécuteur sont des interfaces (`LanguageModel`, `TestRunner`) : on peut brancher un autre fournisseur de modèle, et les tests unitaires utilisent des doublures sans lancer Ollama.

Aucune dépendance d'exécution : seulement Node.js (`fetch`, `child_process`, `util.parseArgs`).

## Développer sur TestPilot

```bash
npm install
npm test          # 35 tests Vitest (détection, prompts, extraction, boucle de réparation, client Ollama…)
npm run build     # compile src/ vers dist/
npm run dev       # compilation en continu
```

Une intégration continue GitHub Actions (`.github/workflows/ci.yml`) lance la compilation et les tests sur Node 20 et 22 à chaque push.

## Feuille de route

- [ ] Mode `--all` : générer les tests manquants de tout un dossier
- [ ] Rapport de couverture avant/après (Istanbul, JaCoCo)
- [ ] Tests Cypress de bout en bout à partir des routes Angular
- [ ] Prise en charge des signaux (`input()`, `output()`, `model()`) dans les règles du prompt
- [ ] Mode « revue » qui signale les assertions affaiblies entre deux versions

## Licence

MIT, voir [LICENSE](LICENSE).
