# Kill the Killer

## Run the game with Docker Compose

Start Docker Desktop or another Docker engine with Compose. Copy `.env.sample` to `.env` when setting up the project for the first time. The sample contains local-only values.

```sh
docker compose up --build --wait
```

Open `http://localhost:8080` and create an account. Save the recovery key shown after signup. Players with existing accounts will see their first key after their next successful login. To change a forgotten password, enter the account email and recovery key in **Forgot Password**. Each successful reset signs out existing sessions and displays a replacement key to save.

After logging in, use **Play** to create a room or **Join Room** to enter an invite code.

Rooms start in **Chill**. Hosts can choose **Ranked** to play for Elo with two or more human accounts. Open **Career** from Home to see your saved Elo and rank.

Nginx serves the frontend and proxies `/api/` and `/ws` on the same origin. The Node API applies PostgreSQL migrations on startup. Accounts and sessions persist in the `postgres-data` volume. Live rooms are held in memory and end when the WebSocket process restarts.

For hosting, terminate HTTPS at a reverse proxy in front of the frontend port. Preserve the browser's `Host` header and WebSocket upgrade headers. Set `APP_ENV=production` and set `APP_ORIGIN` to the public HTTPS origin. Use database credentials specific to the deployment and update `DATABASE_URL` to match.

Set the same generated `RANK_SERVICE_TOKEN` on the backend and WebSocket services to enable Ranked. The WebSocket service uses `AUTH_API_ORIGIN` to reach the backend for both session checks and rank settlement. Keep the token server-side. The backend applies the Elo migration at startup and records completed Ranked matches in `ranked_matches` and `ranked_match_players`.

For development with separate Node processes, point `DATABASE_URL` at a PostgreSQL instance reachable from the host. Set `APP_ORIGIN=http://localhost:5173` for the API and use `AUTH_API_ORIGIN=http://127.0.0.1:3000` for the WebSocket server. Vite proxies the API and WebSocket routes while you run `npm run dev`, `npm run backend`, and `npm run server` in separate terminals. The Node entry points can also load variables from `.env` using `node --env-file=.env backend/index.js` and `node --env-file=.env server/index.js`.

Run `npm test` to check account flows and the WebSocket lobby.

## Private AdminJS dashboard

1. Run `node admin/createCredentials.js` once in the project directory. Save the generated login password in your password manager. Copy `ADMIN_PASSWORD_HASH` and `ADMIN_SESSION_SECRET` into the server’s `.env`, set `ADMIN_EMAIL` to your admin email, and use the generated database password in `ADMIN_DATABASE_URL`. Match the host and database in `DATABASE_URL` and keep a different login such as `ktk_admin`.
2. On that server, run `docker compose run --build --rm admin-setup`, then `docker compose --profile admin up -d --build --wait admin`. The first command provisions the restricted login against the existing database and can be run again to rotate its database password. The provisioning connection needs permission to create roles and grant access to the game tables.
3. From your computer, connect with `ssh -N -L 3001:127.0.0.1:3001 your_ssh_user@your_server_ip`. A graphical SSH client can also forward local port 3001 to remote `127.0.0.1:3001`. If you change `ADMIN_PORT`, use the new port on both ends of the tunnel.
4. Open `http://127.0.0.1:3001/admin` and sign in with the separate admin credentials. Use **Players** to view account data or edit usernames, emails, and passwords. Setting a player password signs out their game sessions and preserves their recovery key. **Ranked Matches** shows read-only match results.

When running Docker on your own computer, you can open the same loopback address directly. The dashboard is published only on loopback. Keep its port closed in your cloud firewall.

In Park, move within 20 map pixels of another model, then hover and click it (or tap on touch screens). NPCs, seated players, and your assigned target receive kills. Other standing players receive punches. Press **F** or tap **Actions** to choose Phone, Talk, Dance, or Scream. Last Man Standing offers restricted area spectating after elimination and shows the final survivor. Hitman respawns killed players after five seconds at a random position inside a random area's playable boundary.

Combat sprite atlases are included. To regenerate the combat and scream poses after changing their source GIFs, run `python scripts/prepare_park_art.py --poses kill punch death pre-stun stun scream-one scream-two scream-three` with Pillow installed. Run the script without `--poses` to rebuild all Park artwork.

Run `python scripts/prepare_rank_art.py` after replacing the source rank GIFs. The generated animations and stills appear in Career and Room.
