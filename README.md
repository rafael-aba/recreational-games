# Game Night 🎲

Party games for remote teams, played in the browser while you're on a video call.
No accounts: someone creates a room, shares the link, and everyone joins with a nickname.

## Games

**🕵️ Odd One Out** (3+ players, best with 4–8)
Everyone gets the same secret word except one player, who gets a similar one and doesn't know they're
different. Players take turns giving one-word clues, then vote for who they think is the odd one.

- Each player who votes for the odd one: **+1**
- The odd one escapes (isn't the single most-voted player): **+3**
- The odd one is caught but guesses everyone else's word: **+2**

**🃏 Bluff Bank** (3+ players)
Everyone sees an obscure question (a strange word, a weird fact, an animal group name) and writes a
believable fake answer. The fakes are mixed with the real answer and everyone votes for the one they
think is true.

- Picking the real answer: **+2**
- Each player fooled by your fake: **+1**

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
    ports:
      - "8080:8080"
```

If you put it behind a reverse proxy (Nginx Proxy Manager, Traefik, Caddy…), turn on **WebSocket
support**: the games talk to the server over `/ws`.

## Adding content

- Odd One Out word pairs: [server/content/word-pairs.js](server/content/word-pairs.js)
- Bluff Bank questions: [server/content/bluff-prompts.js](server/content/bluff-prompts.js)

Team-specific content (inside jokes, team trivia) works great in both.

## Project layout

```
server/
  index.js          HTTP server (static files, /healthz) and WebSocket endpoint
  rooms.js          rooms, players, host, reconnection
  games/            one state machine per game
  content/          word pairs and bluff questions
public/             the single-page frontend (no build step)
test/               game logic tests (node --test)
```
