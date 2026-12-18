# ScalePass

A local event booking demo built with React, Redux Toolkit, Express, PostgreSQL and Redis. Pick up to four seats, hold them for five minutes, then confirm or release them. No payment is taken.

## Run the full stack in Docker

Start Docker Desktop with Linux containers. Open PowerShell and run these commands from the repository root. Docker installs the npm dependencies inside the build, so a fresh checkout can run this without a host Node.js installation.

```powershell
Set-Location 'C:\Users\munta\Documents\Projects\scalepass'
docker compose --profile app up --build -d --wait
docker compose --profile app ps
```

Expect four healthy services named `web`, `api`, `db` and `redis`. Open [ScalePass in Docker](http://127.0.0.1:8080/). The `app` profile includes both application containers. The existing `npm.cmd run services:up` and `npm.cmd run dev` workflow still serves the host frontend on port 5174 and the host API on port 4000.

### Follow a request

```text
Browser at 127.0.0.1:8080
  -> web:80 (Nginx serves the React build)
  -> api:4000 (Nginx forwards /api/ requests to Express)
  -> db:5432 and redis:6379 (Compose service names)
```

- The [web Dockerfile](apps/web/Dockerfile) uses Node to run Vite in the first stage. It copies the generated files into an Nginx image in the second stage. [Nginx](apps/web/nginx.conf) serves those files and forwards requests to the API on the same browser origin.
- The [API Dockerfile](apps/api/Dockerfile) installs the API workspace's runtime packages from the root lockfile. Node 24 runs the existing TypeScript entry point. Compose first waits for PostgreSQL and Redis, then runs the local demo database setup and starts Express.
- The build context is the repository root because both apps use shared files under `packages/`. [.dockerignore](.dockerignore) excludes private env files, local dependencies and build output. [Compose](compose.yaml) supplies the local container URLs at runtime. PostgreSQL uses the existing `pgdata` volume, so the host and container app workflows see the same local bookings.

### Test it

```powershell
curl.exe -fsS -o NUL -w '%{http_code}\n' http://127.0.0.1:8080/
curl.exe -fsS -i http://127.0.0.1:8080/api/events
docker compose --profile app logs --tail 30 api web
```

Expect HTTP 200 for both requests. The second response should contain a JSON array of events and an `X-Cache` header. It may already show `HIT` because the health check reads the events endpoint. In the browser, choose a free seat, click **Hold & review**, then **Release seats**. This exercises a write through Nginx and Express without creating a confirmed booking.

### Rebuild and stop

```powershell
# Rebuild after changing application code
docker compose --profile app up --build -d --wait

# Stop only the application containers and keep PostgreSQL and Redis running
docker compose --profile app stop web api

# Or remove the whole stack's containers and keep the PostgreSQL volume
docker compose --profile app down
```

If port 8080 is already in use, change only the middle number in `127.0.0.1:8080:80` in `compose.yaml` and open the new port. If a service fails to become healthy, run `docker compose --profile app ps -a` and `docker compose --profile app logs --tail 50 api web db redis`. Avoid adding `-v` to `down` unless you intend to delete the local PostgreSQL data.

## Jenkins lab · Test and build Docker images

[Jenkinsfile](Jenkinsfile) defines the pipeline. Jenkins checks out a Git revision, runs the 46 automated tests against disposable PostgreSQL and Redis services, builds the API and web images, and starts both for an HTTP smoke test. The verified images are available on Docker Desktop. You can also enable the [Docker Hub publish stage](#publish-the-verified-images-to-docker-hub).

### 1. Start Jenkins

Start Docker Desktop with Linux containers. From the repository root in PowerShell, run:

```powershell
Set-Location 'C:\Users\munta\Documents\Projects\scalepass'
docker compose -f jenkins/compose.yaml up -d --build
docker compose -f jenkins/compose.yaml logs --tail 40 jenkins
docker compose -f jenkins/compose.yaml exec -T jenkins docker compose version
docker compose -f jenkins/compose.yaml exec -T jenkins cat /var/jenkins_home/secrets/initialAdminPassword
```

Open [Jenkins on port 8090](http://127.0.0.1:8090/) and paste the initial password from your terminal. Follow the setup wizard and create a local admin account. The image already installs Pipeline and Git plugins, so you can skip additional plugin selection if prompted. The password file is for initial setup. On later visits, sign in with your admin account.

The [Jenkins Compose file](jenkins/compose.yaml) keeps the job configuration and build history in `jenkins_home`. It mounts the Docker socket so pipeline steps can build images and start containers on Docker Desktop. That socket grants broad control over the Docker daemon. Keep this lab on loopback and run pipelines from repos you trust.

### 2. Create the job

1. Commit and push the ScalePass changes to the branch you want Jenkins to build. The job reads the committed `Jenkinsfile` and app files from Git.
2. In Jenkins, choose **New Item**, name it `scalepass`, select **Pipeline**, and click **OK**.
3. Under **Pipeline**, set **Definition** to **Pipeline script from SCM**, choose **Git**, and enter the repository clone URL. For a private repo, select a read-only Git credential stored in Jenkins.
4. Set **Branches to build** to `*/main` or your learning branch. Set **Script Path** to `Jenkinsfile`, save, and click **Build Now**.
5. Open the build’s **Console Output** and follow each stage. This setup uses a manual trigger. [Jenkins Pipeline documentation](https://www.jenkins.io/doc/book/pipeline/jenkinsfile/)

### 3. Read the result

| Stage | What to look for |
| --- | --- |
| Checkout | The commit SHA identifies the version Jenkins is testing. |
| Test | Docker builds a Node test image with `npm ci`, starts healthy test databases, and runs `npm test`. A failure stops the image build stage. |
| Build images | Compose builds the same API and web Dockerfiles used in the local Docker lesson. Both get a tag derived from the Jenkins job and build number. |
| Smoke test | Jenkins starts the built images and checks the React page, its JavaScript bundle and three events through the Nginx proxy. |

For a job named `scalepass`, build 1 tags the images `ci-jenkins-scalepass-1`. Use the exact tag printed in your build’s console.

```powershell
docker image ls scalepass-api
docker image ls scalepass-web
docker compose --profile app ps
```

[The CI override](jenkins/compose.ci.yaml) removes host port mappings and gives each build its own Compose project and PostgreSQL volume. Cleanup runs after success or failure and deletes the temporary CI volume. Your normal ScalePass stack on port 8080 uses its own project and data.

### 4. See a failed build

On a disposable learning branch, temporarily change a test assertion to an incorrect expected value. Commit and push that branch, point the job at it, then click **Build Now**. Find the assertion failure under **Test** and verify that **Build images** and **Smoke test** were skipped. Restore the correct assertion and run the job again. Compare the two console logs.

To stop Jenkins and keep the job and build history, run:

```powershell
docker compose -f jenkins/compose.yaml stop
```

If a test cannot start, check the Jenkins console for Docker access errors or service health failures. The CI override uses Compose’s `!reset` syntax, so use a current Docker Desktop Compose plugin. If checkout fails, verify the clone URL, branch and Jenkins credential before debugging Docker.

### Publish the verified images to Docker Hub

Publishing is off by default. When enabled, Jenkins runs **Publish images** after **Smoke test** and pushes the exact two images it already tested, with the same build tag. For example, build 2 of the `scalepass` job pushes `docker.io/YOUR_NAMESPACE/scalepass-api:ci-jenkins-scalepass-2` and `docker.io/YOUR_NAMESPACE/scalepass-web:ci-jenkins-scalepass-2`. The running application keeps its current images.

#### 1. Set up credentials

1. In Docker Hub, create repositories named **scalepass-api** and **scalepass-web** under your user or organization. Choose private visibility if access should be restricted. Record the lowercase namespace that owns both repositories.
2. In Docker Hub, go to **Account settings → Personal access tokens**. Create a token with **Read & Write** access, and set an expiry. Your account needs permission to push to both repositories. [Docker Hub token instructions](https://docs.docker.com/security/access-tokens/)
3. In Jenkins, go to **Manage Jenkins → Credentials → System → Global credentials (unrestricted) → Add Credentials**. Choose **Username with password**. Enter your Docker Hub username, paste the token into **Password**, and set **ID** to `scalepass-dockerhub`. If the repositories live under an organization, the username is still the account used to create the token. [Jenkins credentials binding](https://www.jenkins.io/doc/pipeline/steps/credentials-binding/)

The [publish script](jenkins/publish-images.sh) receives the credential just for the publish step. It passes the token to `docker login` via standard input, tags the two images, pushes them and removes its temporary Docker config when it exits. Use a trusted branch for publishing. [Docker login reference](https://docs.docker.com/reference/cli/docker/login/)

#### 2. Run and verify

Rebuild the Jenkins controller image to ensure the credentials plugin is installed. The existing Jenkins home volume retains your job and credentials.

```powershell
docker compose -f jenkins/compose.yaml up -d --build
```

1. Commit and push the updated pipeline. Run the job once with publishing disabled to pick up the parameters. **Publish images** should be skipped and the build should succeed.
2. Choose **Build with Parameters**. Tick **PUBLISH_IMAGES**, enter your namespace in **DOCKER_HUB_NAMESPACE**, and click **Build**.
3. In **Console Output**, look for **Smoke test** to pass first, then two `Published` lines. Open the **Tags** tab in each Docker Hub repository and check that both have the exact tag printed by Jenkins.
4. To verify both manifests from PowerShell, use the namespace and tag from that run. For private repositories, sign in locally first with `docker login --username YOUR_DOCKER_HUB_USERNAME` and enter a token when prompted.

```powershell
$scalePassNamespace = 'YOUR_NAMESPACE'
$scalePassBuildTag = 'ci-jenkins-scalepass-2'
docker manifest inspect "docker.io/$scalePassNamespace/scalepass-api:${scalePassBuildTag}"
docker manifest inspect "docker.io/$scalePassNamespace/scalepass-web:${scalePassBuildTag}"
```

For the failure drill above, enable publishing on a trusted learning branch with the intentional test failure. Verify that Jenkins skips **Publish images** and that Docker Hub has no tags for that build. If publishing itself fails, check the credential ID, repository names and token permissions. If the first push succeeded and the second failed, its tag stays in the registry. The next successful build publishes both images with its own tag.

## Environment files

Only [`.env.example`](.env.example) belongs in Git. On a new checkout, run this once from the project root to create your private local file without overwriting an existing one.

```powershell
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
git status --short --ignored -- .env*
```

Expect `!!` beside each private file. The example leaves both URLs commented so the local API uses the Docker defaults. Restart the API after editing a file. Variables already set in PowerShell or by a deployment platform take precedence.

| Environment | Private file at project root | Command |
| --- | --- | --- |
| Local Docker demo | `.env.local` | `npm.cmd run dev` (API and web) |
| Development | `.env.development` | `npm.cmd run api -- development` |
| Staging | `.env.staging` | `npm.cmd run api -- staging` |
| Production | `.env.production` | `npm.cmd run api -- production` |

For each nonlocal environment, copy the example to the corresponding private file and supply **both** `SCALEPASS_DATABASE_URL` and `SCALEPASS_REDIS_URL`, or inject them through your deployment platform. Use separate databases, Redis instances and credentials for each environment. Keep secrets out of Git and the frontend.

The profile commands start the API on loopback port 4000. They do not provision services, deploy code or migrate databases. Run one API profile at a time. Keep `npm.cmd run db:setup` local because it loads `.env.local` and inserts demo records. Tests and k6 use local defaults or shell variables, so clear any remote URLs from the shell before running them.

## Current lesson · Cache stampedes and performance testing with k6

When the event list expires, 20 people can open the seat map before the first query finishes. If each server reloads the same data, the database gets a burst of duplicate work. This is a **cache stampede**. ScalePass uses a short Redis lock so one API instance fills the cache while others wait for the result.

### 1. Start the services and API

Use PowerShell, Node.js 24, npm and Docker Desktop with Linux containers. Run these commands from the repository root. Skip `docker desktop start` if Docker is already running. On a fresh checkout, run `npm.cmd ci` after changing directories, with the dev servers stopped.

```powershell
Set-Location "$HOME\Documents\Projects\scalepass"
docker desktop start
npm.cmd run services:up
docker compose ps
docker compose exec -T redis redis-cli PING
docker pull grafana/k6:1.4.2
docker run --rm grafana/k6:1.4.2 version
```

Expect PostgreSQL on port 55432, Redis on 56379, a reply of `PONG` and k6 v1.4.2. Docker runs k6 in a temporary container. This lesson adds no npm packages or database migrations.

The tests and k6 start their own API instances. **For the browser demo only**, run the following commands in a separate terminal at the project root. Database setup preserves existing bookings. Open [ScalePass](http://127.0.0.1:5174/).

```powershell
npm.cmd run db:setup
npm.cmd run dev
```

### 2. Reproduce a cold cache race

```powershell
npm.cmd run test:stampede
```

Look for **20 reads across 2 independent caches, 1 PostgreSQL query**. The [six tests](apps/api/src/stampede.test.ts) also check recovery after errors, a crashed owner, a late owner, a busy lock and a Redis outage.

### 3. Compare the same workload three ways

```powershell
npm.cmd run perf:events
```

Each row starts with an empty cache. k6 sends 20 virtual users to two API instances, with 10 reads per user. It only calls `GET /api/events`. The runner uses a temporary PostgreSQL schema and separate Redis keys. You can leave your demo running.

| Mode | What the servers share | Event queries to expect for 200 requests |
| --- | --- | --- |
| `uncached` | Every read goes to PostgreSQL | 200 |
| `local` | Redis holds the finished list. Each instance shares its own pending query. | Usually 2 if the first reads overlap |
| `redis` | A Redis lock also coordinates the first query across both instances. | 1 |

Check `failures` first. Expect zero in each row. Then compare `queries` and `p95ms`. In one local run, coordination reduced two queries to one while p95 rose from 19.67 ms to 24.53 ms. Waiting can cost time even when it saves database work.

Read the [step-by-step k6 lab](docs/stampede-k6.md) for the code walkthrough, measured results, thresholds and troubleshooting.

### 4. Check the whole project

```powershell
npm.cmd run test:cache
npm.cmd test
npm.cmd run build
git diff --check
```

## Previous lesson · Redis caching for events

Every open seat map polls `GET /api/events` every five seconds. Redis now lets those requests reuse a public event list for up to **30 seconds**. Creating a hold, releasing seats or confirming a booking invalidates that list. It also expires at the next hold deadline if that comes first. PostgreSQL still checks availability and calculates the price when you book.

### See a cache miss followed by a hit

In a second PowerShell terminal, open the repository root. Close any polling ScalePass tabs for this experiment so they cannot fill the cache first. The `DEL` command below evicts only the local event list. It leaves bookings, holds and rate-limit counters intact.

```powershell
$url = 'http://127.0.0.1:4000/api/events'
$key = 'scalepass:cache:events:v1'
docker compose exec -T redis redis-cli DEL $key
1..2 | ForEach-Object {
  curl.exe -sS -D - -o NUL $url | Select-String 'HTTP/|X-Cache:'
}
docker compose exec -T redis redis-cli TTL $key
docker compose exec -T redis redis-cli GET $key
```

| What you see | What happened |
| --- | --- |
| `DEL` returns 0 or 1 | The key was already missing or one snapshot was evicted. |
| First read · `X-Cache: MISS` | Express fetched the events from PostgreSQL and saved them to Redis. |
| Second read · `X-Cache: HIT` | Redis supplied the same events without another database query. |
| `X-Cache: COALESCED` | This request arrived during a miss and reused another request’s work. Look for `shared` in the k6 table. |
| `TTL` and `GET` | Redis shows the seconds left and the cached JSON. Hits do not restart the timer. |
| `X-Cache: BYPASS` | Express served a database result without using or publishing a cached copy. See the [cache lab](docs/event-caching.md). |

### Watch the key expire

With the browser tabs still closed, run this in the same terminal. At the default setting, expect `-2` for the missing key, then a new `MISS`. This changes no seats.

```powershell
Start-Sleep -Seconds 31
docker compose exec -T redis redis-cli TTL $key
curl.exe -sS -D - -o NUL $url | Select-String 'HTTP/|X-Cache:'
```

### Check that seat changes refresh the cache

1. Open [ScalePass](http://127.0.0.1:5174/) and your browser's **Network** panel. Filter on `events`. Inspect the **Response Headers** for `X-Cache`.
2. Choose a free seat and click **Hold & review**. The next event read reloads the list with the seat in `held`. Further polls can use the updated cache.
3. Click **Release seats**. The next read removes that hold. If another tab already refreshed the list, your request can show a hit. Check the response body for the seat change.
4. Repeat with the [15-second timer](#run-a-short-countdown) and let it expire. The cached list must stop showing the seat as held by the next poll. No confirmation or payment is needed.

### Run the automated checks

```powershell
npm.cmd run test:cache
npm.cmd test
npm.cmd run build
git diff --check
```

The [cache tests](apps/api/src/eventCache.test.ts) use their own Redis keys and temporary PostgreSQL schemas. They measure query counts, exercise both booking paths, and simulate a disconnected Redis client. The invalidation warning during the outage test is expected.

Read the [event caching lab](docs/event-caching.md) for the code walkthrough, shorter cache settings, fallback behavior and troubleshooting.

## Previous lesson · Redis rate limiting

The four-seat limit caps **one selection**. A customer could still send many separate hold requests. ScalePass now allows **five attempts to create a hold per IP address in a 60-second window**, shared across events and API instances. Request six returns HTTP 429 before reaching PostgreSQL. Reading the map, confirming a booking and releasing seats remain available.

### Trigger a 429 without holding any seats

Start with a fresh window. If you recently clicked **Hold & review**, wait 60 seconds. In a second PowerShell terminal, run the following block from the repository root.

```powershell
$url = 'http://127.0.0.1:4000/api/holds'
1..6 | ForEach-Object {
  curl.exe -sS -i -H 'Content-Type: application/json' -d '{}' $url
  Write-Output ''
}
docker compose exec -T redis redis-cli GET scalepass:rate:holds:127.0.0.1
docker compose exec -T redis redis-cli TTL scalepass:rate:holds:127.0.0.1
```

The empty JSON body is deliberate. The [limiter](apps/api/src/rateLimit.ts) runs before [validation](apps/api/src/app.ts), so these requests exercise the counter without touching seat inventory.

| Check | Expected result with default settings |
| --- | --- |
| Attempts 1–5 | HTTP 400 because the event ID is missing. `RateLimit-Remaining` falls from 4 to 0. |
| Attempt 6 | HTTP 429 with `Retry-After` in seconds and a JSON message. |
| Redis GET | `6` if there were no other attempts. Blocked requests also count. |
| Redis TTL | Remaining lifetime in seconds. Additional requests do not extend it. |

### Try the browser countdown or check expiry in PowerShell

- **Browser** — Immediately after the six requests, select a seat and click **Hold & review**. The local browser and terminal share the same IP quota. The dialog keeps your selection while the retry countdown runs. No seat is reserved yet. Click **Try again** when enabled, then **Release seats**. The five-minute seat timer is separate from the one-minute rate window.
- **PowerShell** — To test expiry without creating a hold, leave the browser idle. Wait for the window to end, then run the commands below. Expect `-2` for the missing Redis key, then HTTP 400 and four remaining attempts in the new window.

```powershell
Start-Sleep -Seconds 61
docker compose exec -T redis redis-cli TTL scalepass:rate:holds:127.0.0.1
curl.exe -sS -i -H 'Content-Type: application/json' -d '{}' $url
```

### Run the automated experiment

```powershell
npm.cmd run test:limits
npm.cmd test
npm.cmd run build
```

The [integration tests](apps/api/src/rateLimit.test.ts) start two Express instances with different Redis connections. They send 12 concurrent attempts against a shared counter. Five should reach validation and seven should return 429. Tests use temporary PostgreSQL schemas and separate expiring Redis keys. They leave your demo quota alone.

Read the [Redis lab](docs/rate-limiting.md) for the installation command, a shorter window, the Lua script, outage behavior and troubleshooting.

## Previous lesson · Temporary seat holds

A selection stays in the browser until you click **Hold & review**. PostgreSQL then protects the group while you decide. If earlier checks used your quota, let the window expire before starting this exercise. The same five-attempt limit applies across both tabs.

### Run a short countdown

If the dev servers are running, stop them with Ctrl+C in their terminal before restarting. This override lasts for the current PowerShell session. The API reads it at startup.

```powershell
$env:SCALEPASS_HOLD_SECONDS = '15'
npm.cmd run dev
```

Open [ScalePass](http://127.0.0.1:5174/) in two tabs. Use the same event in both. If D1 or D2 is sold, substitute any two free seats. The map checks for changes every five seconds. Refresh the **other** tab if you want to check sooner.

### Test the feature in two tabs

| Test | Steps | Expected result |
| --- | --- | --- |
| Selection | Select D1 in tab A without opening review. | D1 is still available to tab B. |
| Hold | Click **Hold & review** in A. | A shows a countdown. B shows D1 in amber and disables it after the next refresh. |
| Release | Click **Release seats** in A before time runs out. | D1 becomes available in B. Closing the dialog with × or Escape also requests release. |
| Expiry | Hold D1 again and let the timer finish. | A shows **Hold expired**. B can hold D1 again. |
| Competing groups | Select D1 in A and D1 plus D2 in B before either tab starts a hold. Click **Hold & review** in A, then in B. | A gets the hold. B gets a conflict and D2 remains free. Release A's hold. |
| Confirm | Hold D1 and click **Confirm booking** before expiry. | A receives a booking ID. D1 stays grey and sold after the deadline. **This step saves a booking.** |

**Restore five minutes.** Stop the dev servers with Ctrl+C, then run these lines in the same terminal. The allowed duration is 1–3600 seconds. Existing holds keep their original deadline.

```powershell
Remove-Item Env:SCALEPASS_HOLD_SECONDS -ErrorAction SilentlyContinue
npm.cmd run dev
```

### Run repeatable checks

Use a second PowerShell terminal at the repository root. Start PostgreSQL and Redis first. The tests launch their own API servers, work in temporary database schemas and leave demo seats unchanged.

```powershell
npm.cmd run test:holds
npm.cmd run test:race
npm.cmd test
npm.cmd run build
git diff --check
```

Expect one competing hold to return 201 and the other 409. The [hold tests](apps/api/src/holds.test.ts) also cover group rollback, release versus confirmation, token mismatch, replay and expiry. They move a test deadline into the past so you do not need to wait. The [original race test](apps/api/src/race.test.ts) still checks direct bookings.

### Inspect PostgreSQL while a hold is active

Run this from the second terminal while the countdown is visible. The query leaves the private token out of the output.

```powershell
docker compose exec -T db psql -U scalepass -d scalepass -c "SELECT event_id, seat_id, hold_until, ceil(extract(epoch FROM hold_until - now())) AS seconds_left FROM booked_seats WHERE hold_until > now() ORDER BY event_id, seat_id;"
```

Run it again after release, expiry or confirmation. The hold should disappear from this **active** list. An expired row can remain in storage until the next claim replaces it. There is at most one row for each event and seat pair.

### How seat holds work

1. [Redux](apps/web/src/booking.ts) stores the draft. [RTK Query](apps/web/src/eventsApi.ts) sends the selected seats and refreshes the map.
2. [Express](apps/api/src/app.ts) checks the event, seat format, duplicates and four-seat limit. [claimSeats](apps/api/src/bookings.ts) inserts rows in seat order. On a duplicate key, PostgreSQL only replaces an expired hold. If one seat fails, the entire group rolls back.
3. A successful hold returns a private random token and one database deadline. The transaction ends immediately. The [countdown](apps/web/src/HoldDialog.tsx) uses the difference between server time and expiry. No database connection stays open during the countdown.
4. Confirmation locks matching rows, checks the deadline and exact seat set, then converts the hold into one booking. Releasing uses the token so an old request cannot remove another customer's hold.

| Seat state | Database representation |
| --- | --- |
| Available | No row, or the deadline has passed |
| Held | Token present and deadline in the future |
| Sold | Row with no token or deadline, including the demo's pre-sold seats |

See the [PowerShell API walkthrough](docs/seat-holds.md) for request bodies and status codes. The [PostgreSQL lab](docs/postgresql.md) covers installation, Docker, SQL and troubleshooting.

## Demo limits

Keep this app local. The IP limit applies only to `POST /api/holds`. It does not cap the total number of active holds or limit the separate direct booking API. There is no login, payment or cancellation of confirmed bookings. Anyone with a hold token can use it. Refreshing the holding tab loses its in-memory token, and the hold then expires automatically. A lost confirmation response can leave a saved booking. Check the database before retrying.

Stop the app with Ctrl+C. Use `docker compose stop db redis` to stop the containers. PostgreSQL keeps its data. Redis counters reset on restart.
