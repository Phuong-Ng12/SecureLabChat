# Secure Lab Chat

Vision: This application runs a secure, role-based real-time chat application completely containerized via Docker and orchestrated for offline networks.

Follow the steps below to set up and run this app with Docker container.

Run the server on your computer. Other computers and mobile phones can access the chat page on the browser through your IP address:port. To get the real physical IP address of your computer, take the IPv4 address under `Wireless LAN adapter Wi-Fi` if you are using Wi-Fi.

## Requirements
Before starting, ensure you have **Docker Desktop** installed on your laptop.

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

All tests should pass. At the end you should see `# fail 0`. GitHub Actions runs the same two commands on every push and pull request, and `main` requires that check to pass.

#### Unit tests (`test/unit/`)
Fast tests for the plain logic in `lib/`. They do not need the server or a database. They cover:
* the channels each role can open and post in
* the 72-hour message retention cutoff
* password hashing and checking
* the login limit counter

#### Integration tests (`test/integration/`)
These start the real server with a throwaway in-memory database (`DB_PATH=:memory:`) and log in over real Socket.IO connections, so your `data/chat.db` is never touched. `test/integration/auth.test.js` checks that:
* 5 wrong passwords lock an account, even for the correct password, and a successful login resets the count
* an account with an old SHA-256 password hash can still log in, and its hash is upgraded to scrypt

The integration tests use the `socket.io-client` package (a dev dependency). They use a random free port, so they work even while the app is running on port 3000.

To run one file only:
```bash
node --test test/integration/auth.test.js
```

Run the tests before opening a Pull Request. Add a unit test in `test/unit/` when you change code in `lib/`, and an integration test in `test/integration/` when you change how the server handles login or sessions.