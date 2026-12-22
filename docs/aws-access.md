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

The buckets and roles exist on dev and production, made by the template below.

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

## Files buckets and the web app's role

`scripts/aws/factory-files.yaml` is a CloudFormation template for one environment. It makes:

- the bucket `factory-files-<env>` with every setting in
  [board 12: Where files live](./plans/board/12-completeness.md#where-files-live): no public
  access, bucket owner enforced, AES256 encryption, versioning off, CORS for that environment's
  site only, and lifecycle rules for unfinished uploads and `incoming/`;
- a bucket policy that refuses requests without TLS;
- the role `factory-web-<env>`. It trusts only that environment's Vercel project
  (`factory-dev` or `factory`) through the team's existing OIDC identity provider, and may only
  put, get, read the tags of and delete objects in its own bucket.

The template never creates the identity provider. Vercel's team provider,
`oidc.vercel.com/birdwatch-team`, already exists in the account and is shared with other
Birdwatch work, so the template takes its ARN as a parameter.

| Environment | Stack                | Bucket               | Role               | Vercel project |
| ----------- | -------------------- | -------------------- | ------------------ | -------------- |
| dev         | `factory-files-dev`  | `factory-files-dev`  | `factory-web-dev`  | `factory-dev`  |
| production  | `factory-files-prod` | `factory-files-prod` | `factory-web-prod` | `factory`      |

### Deploy or update a stack

Load the key as in [Use it](#use-it), then, from the repo root:

```bash
export AWS_REGION=us-east-2
PROVIDER=$(aws iam list-open-id-connect-providers --output text \
  --query "OpenIDConnectProviderList[?ends_with(Arn, 'oidc.vercel.com/birdwatch-team')].Arn")
aws iam get-open-id-connect-provider --open-id-connect-provider-arn "$PROVIDER" --query ClientIDList
# The list must contain https://vercel.com/birdwatch-team.
aws cloudformation validate-template --template-body file://scripts/aws/factory-files.yaml
aws cloudformation deploy --region us-east-2 --stack-name factory-files-dev \
  --template-file scripts/aws/factory-files.yaml --capabilities CAPABILITY_NAMED_IAM \
  --parameter-overrides Environment=dev OidcProviderArn="$PROVIDER" --tags project=factory
aws cloudformation describe-stacks --region us-east-2 --stack-name factory-files-dev \
  --query 'Stacks[0].Outputs' --output table
```

For production, use `--stack-name factory-files-prod` and `Environment=prod`.

### Check a bucket

```bash
B=factory-files-dev
aws s3api get-bucket-location --bucket $B           # us-east-2
aws s3api get-public-access-block --bucket $B        # all four true
aws s3api get-bucket-ownership-controls --bucket $B  # BucketOwnerEnforced
aws s3api get-bucket-encryption --bucket $B          # AES256
aws s3api get-bucket-versioning --bucket $B          # empty: never turned on
aws s3api get-bucket-cors --bucket $B                # only that environment's site
aws s3api get-bucket-lifecycle-configuration --bucket $B
curl -s -o /dev/null -w '%{http_code}\n' https://$B.s3.us-east-2.amazonaws.com/incoming/x  # 403
```

### Vercel settings

Each project gets three settings in its **production** environment, since both projects deploy
as production ([D80](./design/decisions.md#d80)). None is secret, and no AWS key goes on Vercel.

| Project       | `AWS_ROLE_ARN`                                    | `FILES_BUCKET`       | `FILES_REGION` |
| ------------- | ------------------------------------------------- | -------------------- | -------------- |
| `factory-dev` | `arn:aws:iam::<account id>:role/factory-web-dev`  | `factory-files-dev`  | `us-east-2`    |
| `factory`     | `arn:aws:iam::<account id>:role/factory-web-prod` | `factory-files-prod` | `us-east-2`    |

Set them with the Vercel token in the environment, never on the command line, where the shared
machine's process list would show it:

```bash
p=.envs/.env.production
d=.envs/.env.dev
export VERCEL_TOKEN=$(grep -m1 '^VERCEL_TOKEN=' $p | cut -d= -f2-)
export VERCEL_ORG_ID=$(grep -m1 '^VERCEL_TEAM_ID=' $p | cut -d= -f2-)
export VERCEL_PROJECT_ID=$(grep -m1 '^VERCEL_PROJECT_ID=' $d | cut -d= -f2-)
ROLE=$(aws cloudformation describe-stacks --region us-east-2 --stack-name factory-files-dev \
  --query "Stacks[0].Outputs[?OutputKey=='RoleArn'].OutputValue" --output text)
printf '%s' "$ROLE"           | vercel env add AWS_ROLE_ARN production
printf '%s' factory-files-dev | vercel env add FILES_BUCKET production
printf '%s' us-east-2         | vercel env add FILES_REGION production
vercel env ls production      # the three names, and no AWS_ACCESS_KEY_ID
```

For `factory`, use `VERCEL_PROJECT_ID` from `.envs/.env.production`. A setting reaches the code
at the project's next deployment.

### Tear down

`aws cloudformation delete-stack --region us-east-2 --stack-name factory-files-<env>` removes
the role and keeps the bucket (`DeletionPolicy: Retain`), so files are never lost by accident.
Deleting the bucket after that is a separate, deliberate `aws s3 rb s3://factory-files-<env> --force`.
