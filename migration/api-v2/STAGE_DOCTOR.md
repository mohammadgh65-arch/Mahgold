# Stage Doctor

Stage Doctor is a read-only diagnostic for the isolated cPanel Stage API. It never prints secret values, changes database rows, runs migrations, restarts Passenger, or contacts Production.

## Run

After the Stage package has been updated from the current branch revision, run this single command in the cPanel Terminal:

```bash
source /home/mahgoldi/nodevenv/mahgold-api-stage/22/bin/activate && cd /home/mahgoldi/mahgold-api-stage && npm run stage:doctor
```

This activates the existing Node.js 22 environment, enters the Stage app root, and runs the read-only diagnostic. It does not install packages or restart the app. Do not run it until `stage-doctor.js` and the matching `package.json` script are present in that Stage app directory.

The command checks:
- presence and minimum length of the three independent HMAC secrets;
- Base64 validity and exact decoded length of the MFA encryption key;
- separation of HMAC key values without displaying them;
- `NODE_ENV`;
- Stage database name and runtime database role before opening a read-only transaction;
- PostgreSQL connectivity and administrator MFA factor counts (counts only; no seed, email, or identifier is printed);
- private media directory placement and restrictive permissions;
- public media read and payment safety flags.

A failed check is diagnostic only. Do not generate or replace `MFA_ENCRYPTION_KEY` when an administrator already has a confirmed MFA factor. The existing encrypted TOTP seed requires its original encryption key. Do not run the MFA bootstrap utility to replace an active confirmed factor; it deliberately refuses that operation.

## Safety boundary

- Run only in `/home/mahgoldi/mahgold-api-stage` with Stage-only environment variables.
- Never paste secret values or diagnostic output containing private information into GitHub or chat.
- Do not use Production credentials, databases, origins, or keys.
- Stage Doctor is not a deployment tool. It does not restart the app or alter any state.
