# Example: one image as server, worker and migration

A small app that is ready to run as several containers, with its Dockerfile and its manifests for
Kubernetes. The guide is [docs/deployment.md](../../docs/deployment.md).

A request stores a text and adds a job. A worker counts the words.

| File                          | What it is                                                                                           |
| ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| `config.ts`                   | the settings, all from environment variables, checked at the start                                   |
| `schema.ts`                   | the table. `migrations/` and `drizzle.config.ts` belong to it, as in [drizzle](../drizzle/README.md) |
| `database.ts`                 | the connection pool, its time limits, and what happens when the database restarts                    |
| `app.ts`                      | the controller, the consumer, and the options of the two apps: server and worker                     |
| `main.ts`                     | starts the server, with the times of its shutdown                                                    |
| `worker.ts`                   | starts the worker, which listens for the probes alone                                                |
| `migrate.ts`                  | applies the migrations and ends                                                                      |
| `boot.ts`                     | lets a SIGTERM end a process that is still starting                                                  |
| `app.test.ts`                 | the app without servers, and that the manifests fit the code                                         |
| `package.json`                | the dependencies of the image, and the build                                                         |
| `tsconfig.build.json`         | what `npm run build` compiles into `dist`                                                            |
| `Dockerfile`, `.dockerignore` | the image                                                                                            |
| `k8s/config.yaml`             | the settings that are no secret                                                                      |
| `k8s/migrate.yaml`            | a job that applies the migrations                                                                    |
| `k8s/web.yaml`                | the server: two pods, their probes, a service                                                        |
| `k8s/worker.yaml`             | the workers                                                                                          |
| `k8s/local.yaml`              | PostgreSQL, Redis and a secret, for a trial on your own machine only                                 |

## On your machine

The test needs nothing:

```powershell
pnpm exec vitest run examples/deployment
```

The app needs PostgreSQL and Redis. From this folder:

```powershell
$env:DATABASE_URL = 'postgres://postgres:postgres@localhost:5432/texts'
$env:REDIS_URL = 'redis://localhost:6379'
npx tsx migrate.ts
npx tsx main.ts
```

The worker is `npx tsx worker.ts` in another terminal, with another `PORT`.

## The image

Copy the folder out of the package first. `npm install` writes the `package-lock.json` that the
Dockerfile copies. It also keeps the versions: `package.json` asks for any version of `hinojs`.

```powershell
npm install
docker build -t texts:1 .
```

In the repository of Hino, `pnpm check:image` builds the image with the `hinojs` of the working tree and
checks its shutdown. `pnpm check:image --keep` leaves it as `hino-check-image:latest`:

```powershell
pnpm check:image --keep
docker tag hino-check-image:latest texts:1
```

## On a local cluster

With [kind](https://kind.sigs.k8s.io) and `kubectl`, in a Bash shell:

```bash
kind create cluster --name texts
kind load docker-image texts:1 --name texts

kubectl apply -f k8s/local.yaml -f k8s/config.yaml
kubectl rollout status deployment/postgres deployment/redis

job=$(kubectl create -f k8s/migrate.yaml -o name)
kubectl wait --for=condition=complete --timeout=5m "$job" &&
  kubectl apply -f k8s/web.yaml -f k8s/worker.yaml
kubectl rollout status deployment/texts-web deployment/texts-worker
kubectl port-forward service/texts 3000:80
```

A new version is a new tag: change `image:` in the three files, load the image, and start again at the
job. `kind delete cluster --name texts` removes all of it.
