# live-incident-response

## Run

```bash
docker compose up --build
```

Open http://localhost:8080.

## Develop

```bash
pnpm install
pnpm check      # lint, typecheck, unit tests, build
pnpm test:e2e   # needs the running stack
```
