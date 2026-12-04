# Deploy Kill the Killer with Docker Compose

The four game services are the Nginx frontend, WebSocket server, Node API, and PostgreSQL. The optional AdminJS dashboard runs on a separate private port, and Docker generates its Prisma Client when building the admin image.

## Requirements

- Docker Engine with the Compose plugin, or Docker Desktop running Linux containers. Run `docker compose version` to verify Compose is available.
- A checkout of this repository and permission to run Docker. Run the commands from the directory containing `compose.yaml`. The first build needs access to the container and npm registries and enough disk space for the images and database volume.
- A server-local `.env` based on [`.env.sample`](.env.sample). On a fresh checkout, copy the sample to `.env`. If `.env` already exists, add the missing settings in place. Use deployment-specific credentials on a hosted server and keep `.env` out of version control.
- An available host port for the game frontend, normally `8080`, and a second available loopback port for AdminJS if enabled, normally `3001`. PostgreSQL, the Node API, and the WebSocket server use the internal Docker network.
- For a public deployment, an HTTPS reverse proxy that forwards normal HTTP requests and WebSocket upgrades. For remote AdminJS access, an SSH login to the Docker host.

The images provide Node.js and PostgreSQL, so the game needs no host Node.js, npm, or PostgreSQL installation. To generate admin credentials directly on your computer, use Node.js 24. The [AdminJS section](#run-with-adminjs-and-prisma) also shows a Docker-only command.

## Configure the game

| Setting | What to use |
| --- | --- |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | The database name and login for the Compose PostgreSQL service. Keep the values that match an existing database volume. |
| `DATABASE_URL` | The same database and credentials, in the form `postgresql://USER:PASSWORD@postgres:5432/DB_NAME`. The host `postgres` is the Compose service name. Percent-encode reserved URL characters in credentials. |
| `APP_ENV`, `APP_ORIGIN` | For local testing, use `development` and `http://localhost:8080`. For production, use `production` and the exact public HTTPS origin. The scheme, host, and port must match the browser URL. Use only the origin, without a path. |
| `FRONTEND_BIND_ADDRESS`, `FRONTEND_PORT` | Use `127.0.0.1` and `8080` for local testing or for a reverse proxy running on the same host. |
| `BACKEND_PORT`, `PORT`, `AUTH_API_ORIGIN` | Keep the defaults `3000`, `8787`, and `http://backend:3000`. If you change the backend port, update `AUTH_API_ORIGIN` to match. |
| `ROOM_ALLOWED_ORIGINS` | A comma-separated list of browser origins allowed to connect to the WebSocket server. Include the public game origin when hosting. |
| `RANK_SERVICE_TOKEN` | Required for currency rewards in Chill and Ranked, and for Ranked Elo. On a hosted server, replace the sample with a generated secret. Compose passes the same setting to the backend and WebSocket services. |

The frontend sends account requests to `/api/` and game traffic to `/ws` on the origin you open in the browser. Nginx forwards each to the corresponding service. The backend applies PostgreSQL migrations during startup. The `postgres-data` volume retains accounts, wallets, item unlocks, and Ranked history between restarts. Guest balances are stored in the running backend for the guest session. PostgreSQL's initialization variables apply when the volume is first created. If you rotate a database password later, update the PostgreSQL role and its connection string together. [PostgreSQL Docker image](https://github.com/docker-library/docs/blob/master/postgres/README.md) · [PostgreSQL connection URLs](https://www.postgresql.org/docs/17/libpq-connect.html#LIBPQ-CONNSTRING-URIS)

## Run the game without AdminJS

Leave the `admin` profile unset in `.env` and your shell. The `ADMIN_*` settings may remain as sample placeholders.

```sh
docker compose config --quiet
docker compose up --build --wait
docker compose ps
```

Open [http://localhost:8080](http://localhost:8080) for the default local configuration. To verify the stack, open `/api/health` on that origin and expect `{"status":"ok"}`. Create an account or sign in, save the recovery key if prompted, then open **Play** and create or join a room. This checks the frontend, database-backed sign-in, and WebSocket connection. The `--wait` option leaves the services running in the background after they start. [Docker Compose up](https://docs.docker.com/reference/cli/docker/compose/up/)

If AdminJS is already running and you want to switch to game-only operation, stop it with `docker compose --profile admin stop admin`.

## Run with AdminJS and Prisma

1. Configure and start the game using the preceding steps.
2. Generate the admin credentials locally with `node admin/createCredentials.js`. On a machine with Docker and no host Node.js, use this command from the project directory.

   ```sh
   docker compose --profile admin run --build --rm --no-deps --entrypoint node admin createCredentials.js
   ```

3. Fill in the following entries in the Docker host's `.env`.

   | Setting | What to use |
   | --- | --- |
   | `ADMIN_EMAIL` | The email you will enter in the AdminJS sign-in form. |
   | `ADMIN_PASSWORD_HASH` | Copy the full setting printed by the generator. Save the separate **Admin login password** for the browser sign-in form. |
   | `ADMIN_SESSION_SECRET` | Copy the full setting printed by the generator. |
   | `ADMIN_DATABASE_URL` | Use a separate role such as `ktk_admin` and the generated **Admin database password**. Keep the host, port, and database name identical to `DATABASE_URL`. The setup requires a database password of at least 16 characters. |
   | `ADMIN_PORT` | Use `3001` or another free loopback port. |

   For example, if `DATABASE_URL` points to `postgres:5432/ktk_db`, use the following format and replace the password placeholder with the generated database password.

   ```dotenv
   ADMIN_DATABASE_URL=postgresql://ktk_admin:replace_with_admin_db_password@postgres:5432/ktk_db
   ```

4. Provision the restricted database login, then build and start AdminJS. The setup command uses `DATABASE_URL` to create the role and grant access to the existing game database, so that login needs permission to provision roles and grant access to the game tables. Expect **Admin database access is ready.**

   ```sh
   docker compose run --build --rm admin-setup
   docker compose --profile admin up --build --wait
   docker compose --profile admin ps
   ```

5. Open [http://127.0.0.1:3001/admin](http://127.0.0.1:3001/admin) and sign in with `ADMIN_EMAIL` and the **Admin login password**. The dashboard requires the literal host `127.0.0.1`. For an Oracle VM or another remote host, open an SSH tunnel from your computer first.

   ```sh
   ssh -N -L 3001:127.0.0.1:3001 your_ssh_user@your_server_ip
   ```

   Keep the tunnel open while using AdminJS, and leave the admin port closed to public traffic. If you change `ADMIN_PORT`, use that port on both ends of the tunnel and in the browser URL.

After provisioning, set `COMPOSE_PROFILES=admin` in `.env` if you want subsequent `docker compose up --build --wait` runs to include the dashboard. A fresh database still needs the `admin-setup` command. Prisma Client is generated during the admin image build. [Docker Compose profiles](https://docs.docker.com/compose/how-tos/profiles/)

## Deploy publicly over HTTPS

On the server, set the game origin to the URL players will open. For a reverse proxy running on the same host, keep the frontend bound to loopback. The example uses a DNS name that points to the server and a certificate trusted by players' browsers.

```dotenv
APP_ENV=production
APP_ORIGIN=https://game.example.com
ROOM_ALLOWED_ORIGINS=https://game.example.com
FRONTEND_BIND_ADDRESS=127.0.0.1
FRONTEND_PORT=8080
```

Configure your reverse proxy to forward the public HTTPS site to `http://127.0.0.1:8080`, preserving the request's `Host` header and WebSocket upgrades. For example, a Caddyfile for host-installed Caddy can use the following configuration with DNS and the appropriate firewall access for HTTPS. [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) · [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https)

```caddyfile
game.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

If you only have a public IP and need to test before setting up HTTPS, keep the local development settings and forward the game port over SSH. Open `http://localhost:8080` on your computer while the tunnel runs.

```sh
ssh -N -L 8080:127.0.0.1:8080 your_ssh_user@your_server_ip
```

## Troubleshooting and maintenance

| Symptom | What to check |
| --- | --- |
| **This origin cannot submit account requests** | Match `APP_ORIGIN` to the exact browser origin. For example, `http://localhost:8080` and `http://127.0.0.1:8080` are different origins. Apply the change with `docker compose up -d backend`. |
| Game loads but room creation or joining fails | Look at the WebSocket logs, confirm the browser origin is allowed, and check that the HTTPS proxy passes the WebSocket upgrade to `/ws`. |
| PostgreSQL authentication or database errors | Check `DATABASE_URL` against the database, role, and password already initialized in the volume. The backend logs report migration and readiness failures. |
| Admin setup asks for a separate login and a password of at least 16 characters | Use a different role, the generated database password, and exactly the same host, port, and database name as `DATABASE_URL`. |
| **Forbidden** at `localhost:3001` | Use `http://127.0.0.1:3001/admin`. For a remote host, open the SSH tunnel first. |
| AdminJS rejects the password | Enter the generated **Admin login password** in the browser. If you lost it, generate new credentials, replace only `ADMIN_PASSWORD_HASH` in `.env`, and run `docker compose --profile admin up -d --no-deps --force-recreate admin`. |

```sh
docker compose ps
docker compose logs --tail=100 postgres backend websocket frontend
docker compose --profile admin logs --tail=100 admin
```

Use `docker compose --profile admin down` to stop and remove the stack's containers while retaining the PostgreSQL volume. Omit `--volumes` or `-v` to preserve accounts and Ranked history. A WebSocket restart ends rooms that were in progress. [Docker Compose down](https://docs.docker.com/reference/cli/docker/compose/down/)

## Access AdminJS on the live server

From the project directory on your local computer, open an SSH tunnel to the live Oracle VM. Adjust the path after `-i` if your SSH key is stored elsewhere.

```sh
ssh -N -L 127.0.0.1:3001:127.0.0.1:3001 -i ./oci_keys/private.key -o ExitOnForwardFailure=yes opc@134.185.86.145
```

Keep the terminal open and visit [http://127.0.0.1:3001/admin](http://127.0.0.1:3001/admin). Sign in with your production `ADMIN_EMAIL` and the **Admin login password**.

If SSH shows **Address already in use**, check whether you already have a tunnel open to the live server. Reuse that tunnel if it loads the dashboard. If another local service is using port `3001`, free the port before retrying. Keep port `3001` closed to public traffic on the VM.
