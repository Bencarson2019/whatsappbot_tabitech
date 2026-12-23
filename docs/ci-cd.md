# Automatic checks and deployment

## What runs

On every pull request, every change to `main`, and every Monday:

| Check | What it does |
| --- | --- |
| **Tests** | Syntax check, unit tests, security rules on the source, shell script lint |
| **Database and client isolation** | Real PostgreSQL 16 with pg_cron and the production roles: runs every migration twice, proves clients can't see each other's data, then starts the app and attacks it |
| **Secrets and dependencies** | Looks for leaked secrets in the whole history and for packages with known vulnerabilities |
| **Code security scan** | CodeQL. Results are under the repository's Security tab |

Dependabot opens a pull request each week when packages or build steps have updates.

Run the same locally on Ubuntu with `postgresql-16`, `postgresql-16-cron` and `sudo`:

```bash
npm ci && npm run check && npm test
scripts/ci-database.sh
export DLQ_TEST_ADMIN_URL=postgres://postgres:test@localhost:55432/whatsappbot
npm run test:integration && scripts/ci-smoke.sh
scripts/ci-database.sh drop
```

**Adding a migration:** name it `db/NN_name.sql`. It is picked up automatically and must be safe to run twice.

## Require the checks before merging

GitHub → Settings → Rules → Rulesets → New branch ruleset, target the default branch, then turn on **Restrict
deletions**, **Block force pushes**, **Require a pull request before merging** (0 approvals) and **Require status checks
to pass** with `Tests`, `Database and client isolation` and `Secrets and dependencies`.

## Automatic deployment

Off until the server exists. Once on, each change to `main` that passes the three checks goes live by itself:

1. GitHub connects with a key that can do one thing: ask the server to deploy a commit.
2. The server checks the commit is on `main`, installs it and restarts the app.
3. If the app is not healthy, the server goes back to the previous version and the run turns red.

**Database changes are never automatic.** When files in `db/` changed, the deploy stops before touching anything and
prints the command to run once you have backed up and applied them:

```bash
sudo -u wabot git -C /opt/whatsappbot/app fetch origin main
sudo -u wabot git -C /opt/whatsappbot/app show <COMMIT>:db/<FILE>.sql \
  | sudo -u postgres psql -d whatsappbot -v ON_ERROR_STOP=1 -X
sudo whatsappbot-deploy migrated <COMMIT>
```

### Turning it on

Finish DEPLOY.md first and check the app is healthy. On the server:

```bash
sudo install -m 755 -o root -g root /opt/whatsappbot/app/ops/deploy.sh /usr/local/sbin/whatsappbot-deploy

sudo useradd --create-home --shell /bin/sh wadeploy
echo 'wadeploy ALL=(root) NOPASSWD: /usr/local/sbin/whatsappbot-deploy ci *' | sudo tee /etc/sudoers.d/wadeploy
sudo chmod 440 /etc/sudoers.d/wadeploy && sudo visudo -c
```

On your own computer, make a key only for this and print the server's identity:

```bash
ssh-keygen -t ed25519 -N '' -C github-deploy -f wadeploy_key
ssh-keyscan -t ed25519 <SERVER_HOST>
```

Compare the `ssh-keyscan` line with `/etc/ssh/ssh_host_ed25519_key.pub` on the server. Then put the public key on the
server as one line in `/home/wadeploy/.ssh/authorized_keys` (folder mode 700, file mode 600, owner `wadeploy`):

```
restrict,command="sudo /usr/local/sbin/whatsappbot-deploy ci \"$SSH_ORIGINAL_COMMAND\"" ssh-ed25519 AAAA... github-deploy
```

In GitHub → Settings:

1. **Environments** → New environment `production`; under deployment branches allow only `main`. Tick **Required
   reviewers** if you want to approve each deploy.
2. In that environment add the secrets `DEPLOY_SSH_KEY` (the whole `wadeploy_key` file) and `DEPLOY_KNOWN_HOSTS` (the
   `ssh-keyscan` line).
3. **Secrets and variables → Actions → Variables**: `DEPLOY_HOST` = the same `<SERVER_HOST>`, and
   `DEPLOY_ENABLED` = `true`.

Delete `wadeploy_key` from your computer afterwards. To stop automatic deploys, set `DEPLOY_ENABLED` to `false`.

When `ops/deploy.sh` changes, install it again by hand. That is deliberate: a push to GitHub can't change what runs as
root on the server.
