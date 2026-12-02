# Secure Lab Chat

Vision: This application runs a secure, role-based real-time chat application completely containerized via Docker and orchestrated for offline networks.

Follow the steps below to set up and run this app with Docker container.

Run the server on your computer. Other computers and mobile phones can access the chat page on the browser through your IP address:port. To get the real physical IP address of your computer, take the IPv4 address under `Wireless LAN adapter Wi-Fi` if you are using Wi-Fi.

## Requirements
Before starting, ensure you have **Docker Desktop** installed on your laptop.

## Run the Published Image (no source code needed)
Every time the tests pass on `main`, GitHub Actions builds the app and publishes it as a Docker image at `ghcr.io/phuong-ng12/securelabchat`. To run that tested version on a computer that only has Docker, use `docker-compose.yml` from this repo (plus an optional `certs/` folder, see HTTPS below):

```bash
# only if the package is private: log in with a GitHub token that has read:packages
docker login ghcr.io -u Phuong-Ng12

docker compose -f docker-compose.yml pull
docker compose -f docker-compose.yml up -d
```

Open `http://localhost:3000` (or `https://localhost:3000` if certificates are present). Check it with `docker ps` (the status should become `(healthy)`) and `docker logs secure-lab-chat`.

* **Use `-f docker-compose.yml`.** Docker Compose also loads `docker-compose.override.yml` automatically. That file mounts your source code for development and must be skipped when running the published image.
* **Update to the newest version:**
  ```bash
  docker compose -f docker-compose.yml down
  docker compose -f docker-compose.yml pull
  docker compose -f docker-compose.yml up -d
  ```
* **Your data is safe.** The database lives in the `./data` folder on the host, so `down` and updates do not delete it.
* **Name already in use?** Run `docker rm -f secure-lab-chat` to remove an older container, then start it again.
* The image is built for Intel/AMD (`amd64`). Apple Silicon Macs run it with a platform warning.

## Quick Start Guide for Teammates

### 1. Setup Your Environment Locally
Open your terminal, navigate to your work directory, and run:
```bash
# Clone the repository
git clone <THIS_REPOSITORY_URL>
cd secure-lab-chat

# Checkout the shared staging branch
git checkout staging

# Create an isolated feature branch for your assigned task
git checkout -b feature/your-feature-name
```

### 2. Launch the Development Local Server
To start building your code with **Live Reloading (Hot Reload)** enabled, run:
```bash
docker-compose up --build
```
* Leave this terminal window open. Whenever you hit **Save** inside VS Code, the server inside the container will automatically reboot itself.
* Access the app interface locally at: **`http://localhost:3000`**

### 3. Basic Code Rules
* **Database Updates:** SQLite updates save inside the local `./data` folder automatically. Do not delete this folder.
* **Frontend Changes:** Keep edits isolated within `index.html`.
* **Backend Changes:** Keep socket event listeners isolated within `server.js`.

### HTTPS (self-signed certificate)
The server uses HTTPS when `certs/server.crt` and `certs/server.key` exist. If they are missing, it falls back to plain HTTP and prints a warning in the console, so passwords and messages are **not** encrypted.

Create a certificate on the computer that runs the server, using its LAN IP address (an optional hostname can follow it):
```bash
bash scripts/generate-cert.sh 192.168.1.50
```
* The certificate must include the IP address clients connect to. **Generate it again whenever the server's network or IP changes.**
* Browsers show a warning for a self-signed certificate. Choose Advanced, then Proceed.
* `certs/` is git-ignored. Never commit the key. Docker mounts it read-only (`./certs:/usr/src/app/certs:ro`).

### Branch & Code Contribution Standard
Once your feature passes local multi-window testing:
1. Turn off your local container grid using `docker-compose down`.
2. Commit your code modifications:
   ```bash
   git add .
   git commit -m "feat: description of changes made"
   git push origin feature/your-feature-name
   ```
3. Open a Pull Request (PR) to Staging:
Go to GitHub and click Compare & pull request.
**CRITICAL:** Change the "base" dropdown to `staging`, and set the "compare" dropdown to `feature/notifications`.
Let your teammates review the code changes. Once approved, merge it into `staging`.
Do not target `main`.

4. Deploying to Main:
Once your tests prove everything on the `staging` branch is stable, open a final Pull Request on GitHub matching **Base: `main` <--- compare: `staging`**. Merging this PR represents an official deployment release.

### 4. Run the Tests
The tests use Node's built-in test runner (`node:test`) and run with one command. They need **Node.js 18 or newer** (Node 20 or 22 recommended) installed on your computer. They do not run inside the Docker container, because the container only installs production packages.

```bash
npm ci
npm test
```

All tests should pass. At the end you should see `# fail 0`. To also check line coverage of `lib/` and `database.js` (fails below 70%, needs Node 22):
```bash
npm run test:coverage
```
GitHub Actions runs `npm ci` and `npm test` on Node 20 and 22, runs the coverage check on Node 22, and publishes the Docker image only after a push to `main` where all of those pass. `main` requires the test checks to pass.

#### Unit tests (`test/unit/`)
Fast tests for the plain logic in `lib/`. They do not need the server or a database. They cover:
* the channels each role can open and post in
* the 72-hour message retention cutoff
* password hashing and checking
* the login limit counter

#### Integration tests (`test/integration/`)
These start the real server with a throwaway in-memory database (`DB_PATH=:memory:`) and use real Socket.IO connections, so your `data/chat.db` is never touched. They check:
* `auth.test.js`: 5 wrong passwords lock an account (and a successful login resets the count), and an account with an old SHA-256 password hash can log in and is upgraded to scrypt
* `chat.test.js`: who can post in or join which channels, and admin actions on users (change role, department or password, delete)
* `departments.test.js`: editing and deleting departments

The integration tests use the `socket.io-client` package (a dev dependency). They use a random free port, so they work even while the app is running on port 3000.

To run one file only:
```bash
node --test test/integration/auth.test.js
```

Run the tests before opening a Pull Request. Add a unit test in `test/unit/` when you change code in `lib/`, and an integration test in `test/integration/` when you change how the server handles login or sessions.

## Known Issues and Scope

### Known issues
- Messages and the SQLite file are not encrypted at rest. Protect the host computer and the `./data` folder. Messages older than 72 hours are deleted automatically.
- The login lockout counter is kept in memory, so a server restart clears it.
- The session token is kept in the browser's `localStorage`.
- HTTPS uses a self-signed certificate, so each device must trust it or the browser shows a warning. Without certificates the app falls back to plain HTTP (development only).
- There is no audit log beyond the server console and the security alerts.
- Admin dashboards do not refresh live when another Admin makes a change. Reload the page to see it.
- A message that fails to send is not restored to the input box.
- Only an Admin can set or reset passwords. Users cannot change their own.

### Scope changes
- Department channels were planned for Sprint 1 and moved to Sprint 2, so the team could ship the core chat first.
- Departments are created by an Admin (not dynamically in code). A department cannot be deleted while users belong to it.
- Manager and Admin access to all department channels was deferred from Sprint 2 and delivered in Sprint 3.
- Encryption of stored messages was kept out of scope. The `encrypted_text` column name is reserved for it.