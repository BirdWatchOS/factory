# Access to AWS

How to use Factory's own AWS (Amazon Web Services) user from the command line.

**Decided ([D144](./design/decisions.md#d144)).** Factory has its own AWS user, `factory-admin`,
with full admin rights. Its key lives in the git-ignored `.envs/.env.production`.

**Decided ([D142](./design/decisions.md#d142)).** File uploads are stored in S3 (Amazon's file
storage). How the web app reaches S3 is Proposed in
[board 12: How the web app reaches AWS](./plans/board/12-completeness.md#how-the-web-app-reaches-aws)
([P145](./design/decisions.md#p145)): short-lived credentials through Vercel's OIDC federation
and one narrow role per environment, never this key. The buckets are in `us-east-2`, so
commands for them pass `--region us-east-2`.

## Account and user

| Part     | Value                                    | Notes                                                                                                              |
| -------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Account  | Birdwatch's AWS account                  | Other Birdwatch work lives here too, so every name Factory makes starts with `factory-`.                           |
| User     | `factory-admin`                          | Tagged `project=factory`. Has AWS's `AdministratorAccess` policy.                                                  |
| Settings | `AWS_*` lines in `.envs/.env.production` | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_REGION` (`us-east-1`, AWS's default region for the account). |

Whoever holds this key can do anything in the whole account, Birdwatch's resources included.
Keep it in `.envs/` only. Never put it on Vercel, in code, in logs or in a commit: the repo is
public ([D62](./design/decisions.md#d62)).

## Use it

Load the key into one shell without printing it, then run `aws` commands:

```bash
f=.envs/.env.production
export AWS_ACCESS_KEY_ID=$(grep -m1 '^AWS_ACCESS_KEY_ID=' $f | cut -d= -f2-)
export AWS_SECRET_ACCESS_KEY=$(grep -m1 '^AWS_SECRET_ACCESS_KEY=' $f | cut -d= -f2-)
export AWS_DEFAULT_REGION=$(grep -m1 '^AWS_REGION=' $f | cut -d= -f2-)
aws sts get-caller-identity --query Arn --output text   # ends in user/factory-admin
```

## Rotate the key

Make a new key, put it in `.envs/.env.production`, check it, then delete the old one:

```bash
aws iam list-access-keys --user-name factory-admin
aws iam create-access-key --user-name factory-admin   # copy the two values into .envs, never into chat
aws iam delete-access-key --user-name factory-admin --access-key-id <old key id>
```
