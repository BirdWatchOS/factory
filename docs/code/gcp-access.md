# Access to Google Cloud

How to manage agent machines on Google Compute Engine with the service account key kept in
`.envs/`: from your own computer with `gcloud`, or from code. Set up on 2026-12-10.

> **Status.** Using the Google Cloud project `birdwatch-ai` with a service account key kept in
> the git-ignored `.envs/` is **Decided ([D94](../design/decisions.md#d94))**. Giving that key
> Compute Engine rights only, not project Owner, is **Proposed
> ([P118](../design/decisions.md#p118))**. The machine itself, Docker and idle stop are still
> Proposed in the agent machines plan
> ([03](https://github.com/BirdWatchOS/factory/blob/017b9b5/docs/plans/agent-machines/03-gcp-plan.md)),
> which was removed as unused on 2026-12-12 ([D113](../design/decisions.md#d113)). The code
> servers built on 2026-12-10 use this key and run under systemd instead of Docker (Decided,
> [D105](../design/decisions.md#d105), [servers.md](./servers.md)). Google facts were read on
> 2026-12-10.

## What was set up

| Part                  | Value                                                | Notes                                                                                                                                 |
| --------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Project               | `birdwatch-ai`                                       | Billing is already on. Other Birdwatch AI work lives here too, so every Factory name starts with `factory-`.                          |
| Admin service account | `factory-admin@birdwatch-ai.iam.gserviceaccount.com` | The account the key signs in as.                                                                                                      |
| VM service account    | `factory-vm@birdwatch-ai.iam.gserviceaccount.com`    | The account agent machine VMs run as. It can only write logs and metrics.                                                             |
| Key file              | `.envs/gcp-factory-admin.json`                       | The key of `factory-admin`. Readable by its owner only (mode 600), git-ignored, and kept out of Vercel by `.vercelignore`.            |
| Settings              | `GCP_*` lines in `.envs/.env.production`             | Project, region, zone, both service accounts, the key file's path and the key's ID.                                                   |
| gcloud profile        | `factory`, on the user's Mac                         | Signed in with the key, set to `birdwatch-ai`, `us-central1` and `us-central1-a`. The `default` profile still signs in as the person. |

The key is a [service account key](../design/02-glossary.md#agent-machines-proposed-plan-p110):
whoever holds the file holds the account's rights.

**Why not an API key.** Google's API keys page says a standard API key "doesn't identify a
principal", so IAM cannot decide whether the caller may change anything. Creating, starting and
stopping VMs is checked by IAM, so it needs a signed-in account: a person or a service account.

## What the key can and cannot do

Checked on 2026-12-10 with Google's permission test (`testIamPermissions`), without creating
anything.

| The key can                                                                             | The key cannot                                                                              |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Create, start, stop, suspend, resize and delete VMs (`roles/compute.admin`).            | Change who has access to the project.                                                       |
| Create disks, snapshots, images, networks, firewall rules and IP addresses.             | Make service account keys, its own included.                                                |
| SSH into VMs with sudo, through OS Login (`roles/compute.osAdminLogin`).                | Run a VM as any account but `factory-vm`: not the default compute account, not Vertex AI's. |
| Run VMs as `factory-vm` (`roles/iam.serviceAccountUser`, granted on that account only). | Reach anything outside Compute Engine, such as Vertex AI, storage or billing.               |

`roles/compute.admin` covers every Compute Engine resource in the project, not only Factory's.
`birdwatch-ai` had no VMs on 2026-12-10. If other work adds VMs there later, the key can stop or
delete them too.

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

`factory-toan` is an example name: one agent machine per person (Proposed,
[P110](../design/decisions.md#p110)).

**Create one** in the shape of
[03](https://github.com/BirdWatchOS/factory/blob/017b9b5/docs/plans/agent-machines/03-gcp-plan.md#the-machine):
`e2-standard-4`, Ubuntu 24.04 and a 100 GB balanced disk.

```bash
gcloud compute instances create factory-toan \
  --machine-type=e2-standard-4 \
  --image-family=ubuntu-2404-lts-amd64 --image-project=ubuntu-os-cloud \
  --boot-disk-size=100GB --boot-disk-type=pd-balanced \
  --service-account=factory-vm@birdwatch-ai.iam.gserviceaccount.com --scopes=cloud-platform \
  --metadata=enable-oslogin=TRUE,block-project-ssh-keys=TRUE \
  --labels=app=factory
```

- `enable-oslogin=TRUE` lets the key SSH in as itself.
- `block-project-ssh-keys=TRUE` keeps the project-wide SSH keys of other `birdwatch-ai` work off
  the machine.
- The VM gets a public IP, and the `default` network lets anyone reach port 22, so OS Login is
  what keeps strangers out. Reaching the machine with no public IP is Open
  ([O51](../design/decisions.md#o51)).

**Day to day:**

| To                                     | Run                                                                                                                                                                                                 |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign in                                | `gcloud compute ssh factory-toan`                                                                                                                                                                   |
| Stop it (CPU and memory stop billing)  | `gcloud compute instances stop factory-toan`                                                                                                                                                        |
| Start it                               | `gcloud compute instances start factory-toan`                                                                                                                                                       |
| Suspend or resume it                   | `gcloud compute instances suspend factory-toan` (or `resume`)                                                                                                                                       |
| Make it bigger (stop it first)         | `gcloud compute instances set-machine-type factory-toan --machine-type=e2-standard-8`                                                                                                               |
| Snapshot its disk                      | `gcloud compute disks snapshot factory-toan --snapshot-names=factory-toan-$(date +%Y%m%d)`                                                                                                          |
| Open a port to one address             | `gcloud compute firewall-rules create factory-allow-3773 --allow=tcp:3773 --source-ranges=<your IP>/32 --target-tags=factory`, then `gcloud compute instances add-tags factory-toan --tags=factory` |
| Delete it (its boot disk goes with it) | `gcloud compute instances delete factory-toan`                                                                                                                                                      |

A stopped VM still bills its disk. A running `e2-standard-4` with its disk is about $111 a month
([02](https://github.com/BirdWatchOS/factory/blob/017b9b5/docs/plans/agent-machines/02-providers.md)),
so stop machines you are not using.

**Tried on 2026-12-10** with the `factory` profile, on an `e2-micro` VM named
`factory-smoke-test`: the create command above (with a 10 GB disk), SSH, stop, start and delete
all worked.

| Step   | Result                                                                                       |
| ------ | -------------------------------------------------------------------------------------------- |
| Create | Running in about 15 s.                                                                       |
| SSH    | Signed in as the key's OS Login user (`sa_<number>`), with sudo. The VM ran as `factory-vm`. |
| Stop   | About 53 s to stopped.                                                                       |
| Start  | About 17 s to running; SSH answered about 33 s later.                                        |
| Delete | About 57 s. The boot disk went with it; nothing was left.                                    |

The first SSH a few seconds after creating a VM can fail while the VM is still booting: wait a
little and try again. The first SSH from a computer makes an SSH key pair at
`~/.ssh/google_compute_engine` and adds its public half to the key's OS Login profile; later
sign-ins reuse it. Times on an `e2-standard-4` may differ: measuring them is a first step in
[03](https://github.com/BirdWatchOS/factory/blob/017b9b5/docs/plans/agent-machines/03-gcp-plan.md#first-steps).

## Use it from code

Google's client libraries find the key through Application Default Credentials:

```bash
export GOOGLE_APPLICATION_CREDENTIALS="$PWD/.envs/gcp-factory-admin.json"
```

In Node, use the `@google-cloud/compute` package (D70: use a package). Where the control plane
runs is Open ([O51](../design/decisions.md#o51)). If it runs in Convex, the key's JSON becomes
an environment variable of that Convex deployment, never a file in the repo, as SendGrid's key
did ([D76](../design/decisions.md#d76)).

## Keep the key safe

- The repo is public ([D62](../design/decisions.md#d62)). Never put the key's contents in
  docs, code, logs, chat or commits ([D71](../design/decisions.md#d71)).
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
5. Update every other place that holds the key, such as a Convex environment variable.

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
is why [P118](../design/decisions.md#p118) keeps it to Compute Engine.

## Remove it all

From the `default` profile. Deleting a service account also ends its keys.

```bash
gcloud iam service-accounts delete factory-admin@birdwatch-ai.iam.gserviceaccount.com --project=birdwatch-ai
gcloud iam service-accounts delete factory-vm@birdwatch-ai.iam.gserviceaccount.com --project=birdwatch-ai
gcloud config configurations delete factory
```

Then delete `.envs/gcp-factory-admin.json` and the `GCP_*` lines in `.envs/.env.production`.
