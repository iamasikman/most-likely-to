# Most likely to

A party voting game. The host runs `index.html` on the big screen, guests join from their phones.

- `config.js` holds the Firebase Realtime Database address. While it is empty the page runs a practice game with made-up players.
- `database.rules.json` holds the rules to publish on that database.
- `questions.js` holds the starting questions.

No build step: any static web host will serve it.
