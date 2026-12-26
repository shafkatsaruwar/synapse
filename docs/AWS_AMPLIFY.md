# AWS Amplify migration

Synapse is moving cloud auth, backup, and web hosting to AWS Amplify. The iPhone app stays local-first. Health records still live on the device unless the person chooses cloud backup.

## What moves

| Today | Amplify |
| --- | --- |
| Supabase Auth (email + Sign in with Apple) | Amazon Cognito |
| `user_backups` JSON in Postgres | S3 object `backups/{identityId}/backup.json` plus a `UserBackup` record |
| `doctors` / `appointments` tables | Amplify Data models, owner-only |
| `delete-account` Edge Function | `delete-account` Lambda |
| Caregiver Edge Functions | Stay fail-closed. Cloud caregiver push is not re-enabled by this migration. |
| Marketing site on Vercel (`synapse-web`) | Amplify Hosting (`amplify.yml`) |

iCloud / CloudKit backup is unchanged. It does not use Supabase.

## Safe cutover

The app reads `EXPO_PUBLIC_CLOUD_BACKEND`.

- Unset or any value other than `amplify`: current Supabase behavior.
- `amplify`: Cognito, Amplify Data, and S3.

Do not set `amplify` in a production OTA until:

1. The Amplify app is deployed and `amplify_outputs.json` is generated.
2. Existing Supabase accounts have a migration plan. Cognito does not reuse Supabase user ids, so a person must create or confirm a Cognito account, then restore from a backup they already hold.
3. Sign in with Apple is configured on the Cognito user pool.
4. A new native build includes the Amplify client libraries if the store binary cannot load them from JS alone.

## Deploy (needs an AWS account)

This environment has no AWS credentials, so nothing was deployed.

```bash
npm install
npx ampx sandbox
```

Then connect the GitHub repo in Amplify Hosting. The build spec is `amplify.yml`. Set `NEXT_PUBLIC_SITE_URL` to the Amplify domain. Point auth email links at that domain after DNS moves off Vercel.

## Not done in this change

- Production AWS deploy
- DNS cutover from Vercel
- Bulk user import from Supabase
- Re-enabling cloud caregiver push
- App Store / TestFlight submission
