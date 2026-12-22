# Access to Google Cloud

How to use the Google Cloud service account key with `gcloud` or client libraries.

**Decided ([D94](./design/decisions.md#d94)).** We use the Google Cloud project
`birdwatch-ai` and keep its service account key in the git-ignored `.envs/` directory.

**Proposed ([P118](./design/decisions.md#p118)).** Limit the key to Compute Engine.

See the [Google Cloud sources](./design/references.md#google-cloud-access-read-2026-12-10)
(read 2026-12-10).

## Project and accounts

| Part                  | Value                                                | Notes                                                                                                                                 |
| --------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Project               | `birdwatch-ai`                                       | Billing is already on. Other Birdwatch AI work lives here too, so every name this project uses starts with `factory-`.                |
| Admin service account | `factory-admin@birdwatch-ai.iam.gserviceaccount.com` | The account the key signs in as.                                                                                                      |
| VM service account    | `factory-vm@birdwatch-ai.iam.gserviceaccount.com`    | The account VMs run as. It can only write logs and metrics.                                                                           |
| Key file              | `.envs/gcp-factory-admin.json`                       | The key of `factory-admin`. Readable by its owner only (mode 600), git-ignored, and kept out of Vercel by `.vercelignore`.            |
| Settings              | `GCP_*` lines in `.envs/.env.production`             | Project, region, zone, both service accounts, the key file's path and the key's ID.                                                   |
| gcloud profile        | `factory`, on the user's Mac                         | Signed in with the key, set to `birdwatch-ai`, `us-central1` and `us-central1-a`. The `default` profile still signs in as the person. |

Whoever holds the [service account key](./design/02-glossary.md#code-and-services) holds the
account's rights.

Creating, starting and stopping VMs requires a signed-in person or service account. A standard
API key "doesn't identify a principal", so IAM cannot use it to authorize VM changes.
See [Google's API key guide](https://docs.cloud.google.com/docs/authentication/api-keys)
(read 2026-12-10).

## What the key can and cannot do

| The key can                                                                             | The key cannot                                                                              |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Create, start, stop, suspend, resize and delete VMs (`roles/compute.admin`).            | Change who has access to the project.                                                       |
| Create disks, snapshots, images, networks, firewall rules and IP addresses.             | Make service account keys, its own included.                                                |
| SSH into VMs with sudo, through OS Login (`roles/compute.osAdminLogin`).                | Run a VM as any account but `factory-vm`: not the default compute account, not Vertex AI's. |
| Run VMs as `factory-vm` (`roles/iam.serviceAccountUser`, granted on that account only). | Reach anything outside Compute Engine, such as Vertex AI, storage or billing.               |

`roles/compute.admin` covers every Compute Engine resource in `birdwatch-ai`, including
resources from other teams.

The key cannot widen its own rights. A project Owner can, with the command in
[change what the key can do](#change-what-the-key-can-do).

## Use it from this Mac

The `factory` profile is ready. Add `--configuration=factory` to a `gcloud` command, or set it
for one shell:

```bash
export CLOUDSDK_ACTIVE_CONFIG_NAME=factory
```

The commands in [manage a machine](#manage-a-machine) assume it. The ones that change the key itself
(rotate, change, remove) need a project Owner: run them from the `default` profile, in a shell
without that variable. Check the `factory` profile with:

```bash
gcloud compute instances list
```

**On another computer.** Copy the key file there by a private route (never chat, email or a
repo), put it at `.envs/gcp-factory-admin.json` in a clone, and run from the repo root:

```bash
gcloud config configurations create factory --no-activate
gcloud --configuration=factory auth activate-service-account --key-file="$PWD/.envs/gcp-factory-admin.json"
gcloud --configuration=factory config set project birdwatch-ai
gcloud --configuration=factory config set compute/region us-central1
gcloud --configuration=factory config set compute/zone us-central1-a
```

## Manage a machine

To create a VM, replace the example name `factory-example` and the uppercase placeholders
with your VM name and settings.

```bash
gcloud compute instances create factory-example \
  --machine-type=MACHINE_TYPE \
  --image-family=IMAGE_FAMILY --image-project=IMAGE_PROJECT \
  --boot-disk-size=DISK_SIZE --boot-disk-type=DISK_TYPE \
  --service-account=factory-vm@birdwatch-ai.iam.gserviceaccount.com --scopes=cloud-platform \
  --metadata=enable-oslogin=TRUE,block-project-ssh-keys=TRUE \
  --labels=app=factory
```

- `enable-oslogin=TRUE` lets the key SSH in as itself.
- `block-project-ssh-keys=TRUE` keeps the project-wide SSH keys of other `birdwatch-ai` work off
  the machine.
- The VM gets a public IP, and the `default` network lets anyone reach port 22, so OS Login is what keeps strangers out.

### Day-to-day commands

| To                                     | Run                                                                                                                                                                                                                  |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign in                                | `gcloud compute ssh factory-example`                                                                                                                                                                                 |
| Stop it (CPU and memory stop billing)  | `gcloud compute instances stop factory-example`                                                                                                                                                                      |
| Start it                               | `gcloud compute instances start factory-example`                                                                                                                                                                     |
| Suspend or resume it                   | `gcloud compute instances suspend factory-example` (or `resume`)                                                                                                                                                     |
| Resize it (stop it first)              | `gcloud compute instances set-machine-type factory-example --machine-type=MACHINE_TYPE`                                                                                                                              |
| Snapshot its disk                      | `gcloud compute disks snapshot factory-example --snapshot-names=factory-example-$(date +%Y%m%d)`                                                                                                                     |
| Open a port to one address             | `gcloud compute firewall-rules create factory-allow-port --allow=tcp:PORT --source-ranges=YOUR_IP/32 --target-tags=factory-example`, then `gcloud compute instances add-tags factory-example --tags=factory-example` |
| Delete it (its boot disk goes with it) | `gcloud compute instances delete factory-example`                                                                                                                                                                    |

A stopped VM still bills its disk. Stop machines you are not using.

The first SSH a few seconds after creating a VM can fail while the VM is still booting: wait a
little and try again. The first SSH from a computer makes an SSH key pair at
`~/.ssh/google_compute_engine` and adds its public half to the key's OS Login profile; later
sign-ins reuse it.

## Use it from code

**Decided ([D139](./design/decisions.md#d139)).** The web app's server calls Compute Engine through
[`@googleapis/compute`](https://www.npmjs.com/package/@googleapis/compute), Google's REST client
for Compute Engine. **Proposed ([P141](./design/decisions.md#p141)).** It uses the client's v1 API,
and the `google-auth-library` package signs the calls.

- **The key.** The server setting `GCP_SERVICE_ACCOUNT_KEY` holds a service account's JSON key: a
  Sensitive variable in both Vercel projects. It is not in the `.envs/` files: local tools use the
  key file named by `GCP_KEY_FILE` in `.envs/.env.production`
  ([D71](./design/decisions.md#d71)). Vercel has no key file, so the code parses the setting and
  passes the key's fields to google-auth-library's JWT client, with the scope
  `https://www.googleapis.com/auth/compute`. The client signs every call with it. Only a service
  account key is accepted.
- **The other settings** are `GCP_PROJECT_ID`, `GCP_ZONE` and `GCP_VM_SERVICE_ACCOUNT`.
- **The calls** are the client's `instances` methods get, insert, start, stop, setMetadata and
  delete, which go to
  `https://compute.googleapis.com/compute/v1/projects/<GCP_PROJECT_ID>/zones/<zone>/instances`.
  Each call that changes something passes a `requestId`. When Google Cloud accepts a call to
  create, start or rewrite a machine, the web app's server reads the call's operation again with
  `zoneOperations.get`, under `.../zones/<zone>/operations/<name>`, because Google Cloud can still
  fail it there, as for a full zone. See [17: Google Cloud calls](./design/17-harness-machines.md#google-cloud-calls).

On this Mac, Google's libraries and tools find a key file through Application Default Credentials:

```bash
export GOOGLE_APPLICATION_CREDENTIALS="$PWD/.envs/gcp-factory-admin.json"
```

### A narrower key for the web app's server

**Proposed ([P141](./design/decisions.md#p141)).** `factory-admin` holds `roles/compute.admin` over
every Compute Engine resource in `birdwatch-ai`. We recommend that the web app's server hold the key
of a narrower service account instead, with a custom role that has only these permissions:

| Permission                                                     | What it is for                                                          |
| -------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `compute.instances.get`                                        | Reading a machine's state                                               |
| `compute.instances.create`, `compute.disks.create`             | Creating a machine and its boot disk                                    |
| `compute.instances.start`, `compute.instances.stop`            | Starting and stopping a machine                                         |
| `compute.instances.setMetadata`, `compute.instances.setLabels` | Setting the startup script, the boot hash, the bootstrap and the labels |
| `compute.instances.setServiceAccount`                          | Running a new machine as `factory-vm`                                   |
| `compute.instances.delete`                                     | Deleting a machine                                                      |
| `compute.zoneOperations.get`                                   | Reading how an accepted create, start or metadata call went             |
| `compute.subnetworks.use`, `compute.subnetworks.useExternalIp` | The `default` network and a public address                              |

The account also gets `roles/iam.serviceAccountUser` on `factory-vm` only, so it can run machines as
that account and no other.

A project Owner must create the role and the account, from the `default` profile:
`gcloud iam roles create`, `gcloud iam service-accounts create`, and `add-iam-policy-binding`
commands like the one in [change what the key can do](#change-what-the-key-can-do). Until then, the
web app's server uses the `factory-admin` key. Google's guide to creating a VM lists the permissions
each part of a create needs, and the reference for `zoneOperations.get` names its permission
([sources](./design/references.md#harness-machines-read-2026-12-15), read 2026-12-15).

## Keep the key safe

- The repo is public ([D62](./design/decisions.md#d62)). Never put the key's contents in
  docs, code, logs, chat or commits ([D71](./design/decisions.md#d71)).
- Do not leave copies in Downloads or temp folders. Google's key guide warns against both.
- Rotate the key now and then, and whenever someone who had it leaves.
- **If it leaks, disable it first**, then rotate. Run this from your own `default` profile:

```bash
gcloud iam service-accounts keys disable <GCP_KEY_ID> \
  --iam-account=factory-admin@birdwatch-ai.iam.gserviceaccount.com --project=birdwatch-ai
```

**Rotate**, from the `default` profile (a project Owner), in the repo root:

1. Make a new key:
   `gcloud iam service-accounts keys create .envs/gcp-factory-admin.new.json --iam-account=factory-admin@birdwatch-ai.iam.gserviceaccount.com`
2. Move it into place: `mv .envs/gcp-factory-admin.new.json .envs/gcp-factory-admin.json`, and set
   `GCP_KEY_ID` in `.envs/.env.production` to the new key's ID.
3. Sign the `factory` profile in again with the `activate-service-account` command above.
4. Delete the old key:
   `gcloud iam service-accounts keys delete <old key ID> --iam-account=factory-admin@birdwatch-ai.iam.gserviceaccount.com`
5. Update any other profiles or scripts that use the old key.

`gcloud iam service-accounts keys list --iam-account=factory-admin@birdwatch-ai.iam.gserviceaccount.com`
shows the keys that exist.

## Change what the key can do

From the `default` profile, as a project Owner:

```bash
gcloud projects add-iam-policy-binding birdwatch-ai \
  --member=serviceAccount:factory-admin@birdwatch-ai.iam.gserviceaccount.com \
  --role=<role>
```

`remove-iam-policy-binding` with the same flags takes a role away. `roles/owner` would give the
key everything in `birdwatch-ai`, including the other teams' service accounts and Vertex AI. That
is why [P118](./design/decisions.md#p118) keeps it to Compute Engine.

## Remove it all

From the `default` profile. Deleting a service account also ends its keys.

```bash
gcloud iam service-accounts delete factory-admin@birdwatch-ai.iam.gserviceaccount.com --project=birdwatch-ai
gcloud iam service-accounts delete factory-vm@birdwatch-ai.iam.gserviceaccount.com --project=birdwatch-ai
gcloud config configurations delete factory
```

Then delete `.envs/gcp-factory-admin.json` and the `GCP_*` lines in `.envs/.env.production`.
