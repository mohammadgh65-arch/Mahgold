# Stage Doctor

Stage Doctor is a read-only diagnostic for the isolated cPanel Stage API. It never prints secret values, changes database rows, runs migrations, restarts Passenger, or contacts Production.

## Run

Stage deployment archives intentionally contain runtime files only; the Doctor is published as a separate GitHub Actions artifact named \`mahgold-stage-doctor\`. Extract that artifact and copy only \`stage-doctor.js\` into \`/home/mahgoldi/mahgold-api-stage/\` using the cPanel File Manager. Do not replace the runtime \`package.json\` or \`package-lock.json\`.

Then run this single command in the cPanel Terminal:

\`\`\`bash
source /home/mahgoldi/nodevenv/mahgold-api-stage/22/bin/activate && cd /home/mahgoldi/mahgold-api-stage && node stage-doctor.js
\`\`\`

This activates the existing Node.js 22 environment, enters the Stage app root, and runs the read-only diagnostic. It does not install packages or restart the app. Do not run it until the separate Doctor artifact has been copied into that Stage app directory.

## Checks

The Doctor checks:
- presence and minimum length of the three independent HMAC secrets;
- Base64 validity and exact decoded length of the MFA encryption key;
- separation of HMAC key values without displaying them;
- \`NODE_ENV\`;
- Stage database name and runtime database role before opening a read-only transaction;
- PostgreSQL connectivity and administrator MFA factor counts (counts only; no seed, email, or identifier is printed);
- private media directory placement and restrictive permissions;
- public media read and payment safety flags;
- local API liveness (\`GET /api/health\`) and database readiness (\`GET /api/ready\`);
- anonymous access denial for the administrator session, products, categories, orders, customers and dashboard endpoints.

The HTTP checks send only unauthenticated GET requests to the local loopback interface. They do not submit login credentials, issue cookies, mutate data, or invoke customer/order/payment operations. The origin is restricted to \`127.0.0.1\`, \`localhost\` or \`::1\`; public domains and remote IP addresses are rejected before any request is sent.

By default, the Doctor uses \`http://127.0.0.1:<PORT>\`, where \`PORT\` is the existing Node application port and falls back to \`3000\`. If the cPanel terminal does not inherit the application's port, set \`MAHGOLD_STAGE_DOCTOR_ORIGIN\` to the application's actual loopback URL, for example \`http://127.0.0.1:3000\`. Never set it to a public or Production hostname.

A failed HTTP check means the local API could not be reached or its route/security contract did not match. It does not authorize changing host configuration or deploying code. The Doctor verifies anonymous access boundaries; it does not prove that a real administrator can log in, because it never asks for or uses the administrator password or TOTP.

A failed check is diagnostic only. Do not generate or replace \`MFA_ENCRYPTION_KEY\` when an administrator already has a confirmed MFA factor. The existing encrypted TOTP seed requires its original encryption key. Do not run the MFA bootstrap utility to replace an active confirmed factor; it deliberately refuses that operation.

## Safety boundary

- Run only in \`/home/mahgoldi/mahgold-api-stage\` with Stage-only environment variables.
- Never paste secret values or diagnostic output containing private information into GitHub or chat.
- Do not use Production credentials, databases, origins, or keys.
- Never use the Doctor as a deployment tool. It does not restart the app or alter any state.
