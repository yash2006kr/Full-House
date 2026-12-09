# Development environment · Windows

Installed system Node v22.19.0 and npm 10.9.3 built this checkout. The default agent PATH resolves a separate Node v24.22.3 without npm. In PowerShell prepend the installed system tools for the current shell:

~~~powershell
$env:Path = "$env:ProgramFiles\nodejs;$env:Path"
node -v
npm.cmd -v
~~~

| Task | Command from root |
|---|---|
| Install on fresh checkout | npm ci, then npm --prefix client ci and npm --prefix server ci. Existing dependencies were already installed here. |
| Start local application | npm run dev starts Vite on 5173 and Express on 4000. Leave the Vite Supabase URL/key pair unset for local development. Use isolated DATA_DIR for rehearsal. |
| Build / type-check | npm run build runs tsc -b and Vite in client, then tsc in server. For separate checks use npm --prefix client exec -- tsc -p client/tsconfig.json --noEmit and npm --prefix server exec -- tsc -p server/tsconfig.json --noEmit from root. |
| Tests | npm test runs the five server/tests HTTP suites via tsx. |
| Start compiled local server | npm start after building. |
| Lint / Edge tests | No lint, standalone typecheck or Edge test script declared in the three manifests. Client/server build excludes Deno handlers. |

The root, client and server have separate package-lock.json files. Existing install:all uses npm install in both children. No reinstall or lockfile change was needed.

## Results in this environment

Client and server builds passed. Vite warned that the minified main JS chunk exceeded 500 kB (about 1,572 kB, 458 kB gzip). All five integration tests encountered fetch failed at local HTTP access. An independent loopback server on an ephemeral port reproduced connect EACCES against 127.0.0.1 in this execution environment. Rerun npm test with loopback available to establish gameplay results. Hosted endpoints, production configuration, camera hardware, concurrent teams, deployed schema and mobile layout require a separate staging rehearsal. Local startup logs include access codes; keep those logs private.

## Configuration inventory (names only)

| Scope | Names |
|---|---|
| Vite hosted transport | VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, legacy VITE_SUPABASE_ANON_KEY, optional VITE_EDGE_FUNCTIONS_URL. VITE_EVENT_NAME and VITE_SCHEDULED_START_ISO appear in example/type declarations. |
| Edge runtime and private configuration | SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, FH_AUTH_SECRET, FH_ALLOWED_ORIGINS, FH_INITIAL_TEAM_ACCESS_CODE, FH_BOOTSTRAP_ADMIN_CODE, FH_BOOTSTRAP_SUPER_ADMIN_CODE. |
| Local server | PORT, DATA_DIR, DB_PATH, AUTH_SECRET, ADMIN_ACCESS_CODE, SUPER_ADMIN_ACCESS_CODE, COMMON_TEAM_ACCESS_CODE, DEMO_TEAM_ACCESS_CODE, VOLUNTEER_CODE_PREFIX, QR_TOKEN_TTL_SECONDS. NODE_ENV is also listed in environment/deployment configuration. |
| Example discrepancy | .env.example lists TEAM_ACCESS_CODE; server/src/config.ts reads COMMON_TEAM_ACCESS_CODE and DEMO_TEAM_ACCESS_CODE. Verify local settings against code. |

Keep host credentials in their managed environment. Every VITE_ value enters the public client build. The local server consumes process.env; set local values in the launching shell. Historical deployment steps live in VERCEL_DEPLOYMENT.md and SUPABASE_DEPLOYMENT.md. Onboarding needs no production deployment or schema command.
