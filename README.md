# Game Night 🎲

Party games for remote teams, played in the browser while you're on a video call.
No accounts: someone creates a room, shares the link, and everyone joins with a nickname.
Each room plays in **English** or **Brazilian Portuguese**, chosen when the room is created
(the host can switch it in the lobby). The theme button in the header switches between matching the
system, light and dark.

## Games

**🕵️ Odd One Out / O Intruso** (3+ players, best with 4–8)
Everyone gets the same secret word except one player, who gets a similar one and doesn't know they're
different. Players take turns giving one-word clues, then pick who they think is the odd one and confirm
their vote.

- Each player who votes for the odd one: **+1**
- The odd one escapes (isn't the single most-voted player): **+3**
- The odd one is caught but guesses everyone else's word: **+2**

**🃏 Bluff Bank / Blefe** (3+ players)
Everyone sees an obscure question (a strange word, a weird fact, an animal group name) and writes a
believable fake answer. The fakes are mixed with the real answer and everyone votes for the one they
think is true.

- Picking the real answer: **+2**
- Each player fooled by your fake: **+1**

**🎭 Who Am I? / Quem Sou Eu?** (2+ players)
One player is the guesser; everyone else sees a character with their picture: a famous person, or
someone from a movie, series, cartoon or anime. The guesser asks yes/no questions (out loud on the
call, or typed in the app) and the others answer Yes / No / Sort of, until the guesser names the
character. Everyone takes a turn as the guesser. The host picks which categories are in play and how
many questions each round allows (10, 20 or 30).

- Guesser: **10 points, minus 1 for every 2 questions** (minimum 2). Wrong guesses count as a question.
- Everyone else: **+1** when the character is guessed.
- If the guess matcher misses a right answer (a typo, a nickname), any answerer can press
  *Count it as right*.

Character pictures are the lead image of each character's English Wikipedia article. The server looks
them up when a round starts and players' browsers load them from Wikimedia, so **the container needs
internet access** for pictures. Without it, the game still works and just shows names.

### Hosting a game

- The person who creates the room is the **host**. If the host leaves or is offline for 20 seconds,
  the host role passes to the next player.
- The host picks the game, starts it, moves to the next round and ends the game. If someone stops
  responding, the host can **skip** their turn or close voting.
- Players who join mid-round watch that round and are dealt into the next one.
- A page reload rejoins the same room automatically, because each browser tab keeps its own session.

## Running it

### Locally

```bash
npm install
```

```bash
npm start
```

Then open http://localhost:3000. Use `npm run dev` to restart automatically on changes, and `npm test`
to run the game logic tests. To play-test alone, open several browser tabs: each tab is a separate player.

### Configuration

| Variable | Default | Description |
| -------- | ------- | ----------- |
| `PORT`   | `3000`  | Port the web server and WebSocket listen on |
| `ADMIN_USER` | _(unset)_ | Username for the admin page |
| `ADMIN_PASSWORD` | _(unset)_ | Password for the admin page. The admin page is off unless both are set |

The server keeps all state in memory. Restarting the container ends any games in progress.

## Docker image

On every push to `main`, the [GitHub Actions workflow](.github/workflows/docker-publish.yml) runs the
tests and publishes a multi-arch image (amd64 and arm64) to the GitHub Container Registry:

- `ghcr.io/rafael-aba/recreational-games:latest`: the latest `main`
- `ghcr.io/rafael-aba/recreational-games:sha-<commit>`: a specific commit
- `ghcr.io/rafael-aba/recreational-games:1.2.3` and `:1.2`: pushing a `v1.2.3` git tag

Pull requests build the image without publishing it.

> **Package visibility:** check the package under your GitHub profile → *Packages*. If it is private,
> either make it public (*Package settings → Change visibility*) or add GHCR credentials to TrueNAS
> (a personal access token with `read:packages`).

### TrueNAS (custom app YAML)

Pick the port in both places. The app listens on whatever `PORT` says:

```yaml
services:
  game-night:
    image: ghcr.io/rafael-aba/recreational-games:latest
    restart: unless-stopped
    environment:
      PORT: 8080
      ADMIN_USER: admin
      ADMIN_PASSWORD: pick-a-long-password
    ports:
      - "8080:8080"
```

If you put it behind a reverse proxy (Nginx Proxy Manager, Traefik, Caddy…), turn on **WebSocket
support**: the games talk to the server over `/ws`.

## Admin page

With `ADMIN_USER` and `ADMIN_PASSWORD` set, open `/admin` (for example `http://truenas.local:8080/admin`)
and log in with them. It lists every open room, with its game, round, players and last activity,
refreshes every 5 seconds, and can **close a room** or **close all rooms**. Players in a closed room go
back to the home page with a message saying the administrator closed it.

The login uses the browser's built-in password prompt (HTTP Basic auth). After 10 failed attempts from
the same address, logins are blocked for 15 minutes. Basic auth sends the password with every request,
so if the site is reachable from outside your network, put it behind HTTPS (your reverse proxy).
To log out, close the browser.

## Adding content

- Odd One Out word pairs, in both languages: [server/content/word-pairs.js](server/content/word-pairs.js)
- Bluff Bank questions, one list per language: [server/content/bluff-prompts.js](server/content/bluff-prompts.js)
- Who Am I characters and categories: [server/content/characters.js](server/content/characters.js).
  `wiki` must be the exact English Wikipedia article title, and `pt` is the Brazilian name when it differs.
- Interface text in both languages: [public/i18n.js](public/i18n.js)

Team-specific content (inside jokes, team trivia, your own colleagues as Who Am I characters) works great in all of them.

## Project layout

```
server/
  index.js          HTTP server (static files, /healthz) and WebSocket endpoint
  rooms.js          rooms, players, host, reconnection
  games/            one state machine per game
  images.js         Wikipedia picture lookup for Who Am I
  content/          word pairs, bluff questions and characters
public/             the single-page frontend (no build step); i18n.js holds all UI text
test/               game logic tests (node --test)
```
