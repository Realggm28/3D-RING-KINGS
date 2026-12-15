# Ring King

Ring King is a 3D browser boxing game. The HTML includes the rules, renderer, artwork, fonts, and synthesized sound.

## Play offline

Open `index.html` in a current browser. Quick Bout, Sparring Room, Local Versus, and the Daily Challenge work offline. The home-screen download button saves a fresh standalone copy of the game.

- **Quick Bout** offers three bot levels. Club Rules is best of three. Bell Rush is one 30-second round.
- **Local Versus** uses WASD and F/G/H for Red on the left, and arrow keys and I/O/P for Blue on the right. F and I jab, G and O hook, and H and P guard. On touchscreens each fighter gets a set of buttons.
- **Sparring Room** lets you practice against a partner who guards and moves without punching.

## Serve the whole game locally

Install Node.js 20 or later. Keep `server.js` and `index.html` in the same directory. Open a terminal there and run:

```sh
node server.js
```

Open `http://localhost:8080`. To check online play on one computer, open the same address in two separate browser windows or profiles. Choose **Play Online**, enter a display name in each window, then host in the first window and join with the displayed code in the second. A third window can spectate.

## Publish on GitHub Pages

Upload `index.html` to the root of `main`. In the repository’s Pages settings, select deployment from `main` and the root folder. This copy supports all offline modes on the website.

For online rooms, deploy `server.js` and the original `index.html` together on a Node host with a public HTTPS address. The start command is `node server.js`. The server listens on the host’s `PORT` environment variable or defaults to 8080. Use one running instance and configure the host to keep it running during games. Serving the whole game at that public server address also works.

To connect your GitHub Pages front end to the server:

1. On the Node host, set `RING_WEB_ORIGIN` to the Pages origin, such as `https://YOURNAME.github.io`. Leave out the repository path and trailing slash. Restart the server after changing it.
2. Run the command below locally with your actual public server origin. It writes a configured `pages/index.html`.
3. Upload that generated file as `index.html` at the root of `main`. Players can use room codes and invite links without configuring anything.

```sh
node server.js --pages https://YOUR-ROOM-SERVER.example
```

After deployment, open the public Pages address in separate browser sessions. Host, join via a copied invite link, and spectate from a third session. If the game reports the room server is unavailable, open `/health` on the Node host and check the configured origin on both sides.

Rooms and active matches run in memory. Keep your group in the same room and use **Request rematch** to build its standings. Each participating browser saves the latest completed room’s standings locally. Room codes and matches expire if a player disconnects or the server restarts.
