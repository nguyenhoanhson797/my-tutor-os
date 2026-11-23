#!/usr/bin/env bash
# Prepare a fresh Ubuntu 24.04 host (amd64 or arm64) for the free-tier deploy.
#
# Usage, on the VM, as the first login (root or a sudo user):
#   sudo monolith/deploy/free-tier-bootstrap/bootstrap.sh --tag v0.1.0 --ssh-key ~/id.pub
#
# What it does, in order:
#   1. operator account (`deploy`), sudo and docker groups, key-only SSH
#   2. base packages, unattended security upgrades
#   3. 2 GB swap file (a Next.js build plus ClamAV is tight on 12 GB)
#   4. ufw: deny incoming except 22, 80, 443
#   5. Docker Engine and the Compose plugin from Docker's apt repository
#   6. clone at /opt/my-tutor-os, checkout the requested tag
#   7. deploy/.env from the template + generate-secrets.sh
#   8. deploy.sh <tag> and smoke-check.sh, unless --skip-deploy
#
# Every step checks before it acts, so the script can be re-run after a fix.
# It never prints a secret: .env values stay on disk, and only key names are
# reported. Placeholders are refused instead of deployed.
#
# Options:
#   --tag <git-tag>      release to deploy (default: newest local tag after clone)
#   --ssh-key <key>      public key file, or a literal ssh-ed25519/ssh-rsa line,
#                        installed for the operator. Without it beside an empty
#                        authorized_keys, SSH hardening is skipped (so nobody is
#                        locked out) and the script says so.
#   --user <name>        operator account (default: deploy)
#   --dir <path>         checkout directory (default: /opt/my-tutor-os)
#   --repo-url <url>     clone URL (default: ask git for the origin of the copy
#                        this script is run from, else refuse)
#   --swap-mb <size>     swap file size (default: 2048)
#   --skip-deploy        stop after .env is generated
#   --dry-run            print the steps and change nothing
#   -h, --help           this text
#
# Exit codes: 0 done, 1 error, 3 owner values still missing (nothing deployed).

set -Eeuo pipefail

OP_USER=deploy
APP_DIR=/opt/my-tutor-os
REPO_URL=
SSH_KEY=
TAG=
SWAP_MB=2048
SKIP_DEPLOY=0
DRY_RUN=0

step_no=0
step() { step_no=$((step_no + 1)); printf '\n== %d. %s\n' "$step_no" "$*"; }
say() { printf '   %s\n' "$*"; }
warn() { printf '   WARNING: %s\n' "$*" >&2; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
run() {
	if [ "$DRY_RUN" -eq 1 ]; then
		printf '   [dry-run] %s\n' "$*"
		return 0
	fi
	"$@"
}

usage() {
	awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "${BASH_SOURCE[0]}"
	exit 0
}

while [ "$#" -gt 0 ]; do
	case "$1" in
	--tag)
		TAG="${2:?--tag needs a value}"
		shift 2
		;;
	--ssh-key)
		SSH_KEY="${2:?--ssh-key needs a value}"
		shift 2
		;;
	--user)
		OP_USER="${2:?--user needs a value}"
		shift 2
		;;
	--dir)
		APP_DIR="${2:?--dir needs a value}"
		shift 2
		;;
	--repo-url)
		REPO_URL="${2:?--repo-url needs a value}"
		shift 2
		;;
	--swap-mb)
		SWAP_MB="${2:?--swap-mb needs a value}"
		shift 2
		;;
	--skip-deploy) SKIP_DEPLOY=1; shift ;;
	--dry-run) DRY_RUN=1; shift ;;
	-h | --help) usage ;;
	*) die "unknown argument: $1 (try --help)" ;;
	esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_SRC="$(cd "$SCRIPT_DIR/../.." && pwd)"
DEPLOY_DIR="$APP_DIR/monolith/deploy"

[ "$DRY_RUN" -eq 1 ] || [ "$(id -u)" -eq 0 ] || die "run this with sudo (it creates a user, edits sshd and ufw, installs packages)"
if [ -r /etc/os-release ]; then
	# shellcheck disable=SC1091
	. /etc/os-release
fi
if [ "${ID:-}" != "ubuntu" ]; then
	if [ "$DRY_RUN" -eq 1 ]; then
		warn "not an Ubuntu host (${ID:-no /etc/os-release}); dry-run prints the plan only"
	else
		die "this script supports Ubuntu only (found ${ID:-unknown})"
	fi
elif [ "${VERSION_ID:-}" != "24.04" ]; then
	warn "written for Ubuntu 24.04; this host is ${VERSION_ID:-unknown}. Continue only if the runbook says so."
fi

# dpkg knows the Debian arch name; uname is the fallback for a dry-run elsewhere.
arch="$(dpkg --print-architecture 2>/dev/null || uname -m)"
case "$arch" in
amd64 | arm64) say "architecture: $arch (both are supported by every pinned image)" ;;
x86_64) say "architecture: amd64 (dry-run host name; Ubuntu reports amd64)" ;;
aarch64) say "architecture: arm64 (dry-run host name; Ubuntu reports arm64)" ;;
*) die "unsupported architecture: $arch" ;;
esac

if [ "$DRY_RUN" -eq 1 ]; then
	printf 'DRY RUN: printing the plan; no user, file, package or container is changed.\n'
fi

if [ "$DRY_RUN" -eq 0 ]; then
	# Apt must stay non-interactive; a prompt would hang an automated run.
	export DEBIAN_FRONTEND=noninteractive
fi

# Run something as the operator account. Group membership (docker) is picked up
# by the new process, so no logout is needed.
as_op() {
	run runuser -u "$OP_USER" -- "$@"
}

apt_install() {
	# Install only what is missing, so a re-run is quiet and offline-safe.
	local missing=() pkg
	for pkg in "$@"; do
		dpkg-query -W -f='${Status}' "$pkg" 2>/dev/null | grep -q "install ok installed" || missing+=("$pkg")
	done
	[ "${#missing[@]}" -gt 0 ] || return 0
	say "installing: ${missing[*]}"
	if [ "$DRY_RUN" -eq 1 ]; then
		printf '   [dry-run] apt-get update && apt-get install -y %s\n' "${missing[*]}"
		return 0
	fi
	apt-get update -qq
	apt-get install -y --no-install-recommends "${missing[@]}"
}

step "Operator account '$OP_USER'"
if id "$OP_USER" >/dev/null 2>&1; then
	say "user exists"
else
	run adduser --disabled-password --gecos "" "$OP_USER"
	run usermod -aG sudo "$OP_USER"
	say "created"
fi
# Key-only SSH means no Unix password, and sudo would otherwise be unusable.
# The docker group is already root-equivalent, so NOPASSWD sudo adds no real
# privilege; it is written explicitly instead of leaving a broken sudo path.
SUDOERS_DROPIN=/etc/sudoers.d/90-tutor-deploy
if [ ! -f "$SUDOERS_DROPIN" ]; then
	if [ "$DRY_RUN" -eq 1 ]; then
		printf '   [dry-run] install %s: "%s ALL=(ALL) NOPASSWD:ALL" (mode 440)\n' "$SUDOERS_DROPIN" "$OP_USER"
	else
		sudoers_tmp="$(mktemp)"
		printf '%s ALL=(ALL) NOPASSWD:ALL\n' "$OP_USER" >"$sudoers_tmp"
		visudo -cf "$sudoers_tmp" >/dev/null || die "generated sudoers rule failed validation"
		install -m 440 -o root -g root "$sudoers_tmp" "$SUDOERS_DROPIN"
		rm -f "$sudoers_tmp"
		say "wrote $SUDOERS_DROPIN"
	fi
fi
# Docker is installed later; add to the group now and again then, since groupadd
# fails silently when the group does not exist yet.
if getent group docker >/dev/null 2>&1; then
	run usermod -aG docker "$OP_USER"
fi
if [ "$DRY_RUN" -eq 1 ]; then
	printf '   [dry-run] install -d -m 700 -o %s -g %s /home/%s/.ssh\n' "$OP_USER" "$OP_USER" "$OP_USER"
else
	install -d -m 700 -o "$OP_USER" -g "$OP_USER" "/home/$OP_USER/.ssh"
fi

step "SSH key and key-only login"
AUTH_KEYS="/home/$OP_USER/.ssh/authorized_keys"
if [ -n "$SSH_KEY" ]; then
	if [ -f "$SSH_KEY" ]; then
		key_line="$(tr -d '\r' <"$SSH_KEY" | grep -E '^(ssh-ed25519|ssh-rsa|ecdsa-sha2-)' | head -n1 || true)"
		[ -n "$key_line" ] || die "$SSH_KEY holds no public key line"
	else
		key_line="$(printf '%s' "$SSH_KEY" | tr -d '\r')"
		printf '%s' "$key_line" | grep -qE '^(ssh-ed25519|ssh-rsa|ecdsa-sha2-)' \
			|| die "--ssh-key is neither a key file nor a public key line"
	fi
	# Dedupe on the key body, not the whole line (comments differ).
	key_body="$(printf '%s' "$key_line" | awk '{print $1" "$2}')"
	if [ -f "$AUTH_KEYS" ] && grep -qF "$key_body" "$AUTH_KEYS"; then
		say "key already installed"
	else
		if [ "$DRY_RUN" -eq 0 ]; then
			printf '%s\n' "$key_line" >>"$AUTH_KEYS"
			chmod 600 "$AUTH_KEYS"
			chown "$OP_USER:$OP_USER" "$AUTH_KEYS"
		fi
		say "key installed"
	fi
fi

if [ -s "$AUTH_KEYS" ] || [ "$DRY_RUN" -eq 1 ]; then
	SSHD_DROPIN=/etc/ssh/sshd_config.d/10-tutor-hardening.conf
	if [ ! -f "$SSHD_DROPIN" ]; then
		if [ "$DRY_RUN" -eq 0 ]; then
			cat >"$SSHD_DROPIN" <<'EOF'
# My Tutor OS: key-only SSH. Written by free-tier-bootstrap/bootstrap.sh.
# Ubuntu's main sshd_config includes this directory first, so these win.
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
EOF
		fi
		say "wrote $SSHD_DROPIN"
	fi
	if [ "$DRY_RUN" -eq 0 ]; then
		# Refuse to reload a config that sshd itself would reject. Keep the current
		# session open until a second login has been tested by hand.
		sshd -t || die "sshd rejected its configuration; not reloading (check $SSHD_DROPIN)"
		systemctl reload ssh 2>/dev/null || systemctl reload sshd \
			|| warn "could not reload ssh; the new config applies at the next restart"
	fi
	say "key-only login enabled (test a second login before closing this one)"
else
	warn "no authorized key for '$OP_USER': SSH hardening skipped, password login stays on."
	warn "Re-run with --ssh-key <file.pub>, then test a second login."
fi

step "Base packages and unattended security upgrades"
apt_install ca-certificates curl git ufw openssl age rclone unattended-upgrades
if [ "$DRY_RUN" -eq 0 ]; then
	# Non-interactive equivalent of dpkg-reconfigure -plow unattended-upgrades.
	cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF
	systemctl enable --now unattended-upgrades >/dev/null 2>&1 || warn "could not enable unattended-upgrades"
fi
say "security updates enabled"

step "Swap (${SWAP_MB} MB)"
if swapon --show=NAME --noheadings 2>/dev/null | grep -qx "/swapfile"; then
	say "/swapfile is already active"
elif [ -f /swapfile ]; then
	say "/swapfile exists but is not active; enabling"
	run chmod 600 /swapfile
	run mkswap /swapfile
	run swapon /swapfile
else
	if [ "$DRY_RUN" -eq 1 ]; then
		printf '   [dry-run] create %s MB /swapfile, mkswap, swapon\n' "$SWAP_MB"
	else
		if ! fallocate -l "${SWAP_MB}M" /swapfile 2>/dev/null; then
			# fallocate is unsupported on some filesystems; dd always works.
			dd if=/dev/zero of=/swapfile bs=1M count="$SWAP_MB" status=none
		fi
		chmod 600 /swapfile
		mkswap /swapfile >/dev/null
		swapon /swapfile
	fi
	say "created"
fi
if ! grep -qE '^/swapfile[[:space:]]' /etc/fstab; then
	if [ "$DRY_RUN" -eq 1 ]; then
		say "[dry-run] add /swapfile to /etc/fstab"
	else
		printf '/swapfile none swap sw 0 0\n' >>/etc/fstab
		say "added to /etc/fstab"
	fi
fi
if [ ! -f /etc/sysctl.d/99-tutor-swap.conf ]; then
	if [ "$DRY_RUN" -eq 0 ]; then
		printf 'vm.swappiness=10\n' >/etc/sysctl.d/99-tutor-swap.conf
		sysctl -q -p /etc/sysctl.d/99-tutor-swap.conf
	fi
	say "swappiness 10"
fi

step "Firewall (ufw: 22, 80, 443)"
if [ "$DRY_RUN" -eq 0 ]; then
	ufw default deny incoming >/dev/null
	ufw default allow outgoing >/dev/null
	ufw allow 22/tcp >/dev/null
	ufw allow 80/tcp >/dev/null
	ufw allow 443/tcp >/dev/null
	ufw --force enable >/dev/null
	ufw status | sed 's/^/   /'
else
	say "[dry-run] ufw default deny incoming; allow 22,80,443; enable"
fi
warn "Docker publishes container ports past ufw. compose.prod.yaml publishes only 80 and 443."

step "Docker Engine and Compose plugin"
if [ "$DRY_RUN" -eq 1 ]; then
	say "[dry-run] install Docker Engine + Compose plugin from Docker's apt repository if missing"
	say "[dry-run] require docker compose >= 2.20 (up --wait)"
elif command -v docker >/dev/null 2>&1; then
	say "docker already installed: $(docker --version)"
else
	install -m 0755 -d /etc/apt/keyrings
	curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
	chmod a+r /etc/apt/keyrings/docker.asc
	printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu %s stable\n' \
		"$arch" "$VERSION_CODENAME" >/etc/apt/sources.list.d/docker.list
	apt-get update -qq
	apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
if [ "$DRY_RUN" -eq 0 ]; then
	systemctl enable --now docker >/dev/null 2>&1 || true
	usermod -aG docker "$OP_USER"
	compose_version="$(docker compose version --short 2>/dev/null || true)"
	[ -n "$compose_version" ] || die "the docker compose plugin is missing"
	# deploy.sh needs `up --wait`, which arrived in Compose 2.20.
	if [ "$(printf '2.20\n%s\n' "$compose_version" | sort -V | head -n1)" != "2.20" ]; then
		die "docker compose $compose_version is older than 2.20 (deploy.sh needs up --wait)"
	fi
	say "docker $(docker --version | awk '{print $3}' | tr -d ,), compose $compose_version"
	say "if Docker Hub starts refusing pulls, run 'docker login' once as $OP_USER (free tier is rate-limited)"
fi

step "Checkout at $APP_DIR"
if [ -z "$REPO_URL" ]; then
	REPO_URL="$(git -c safe.directory='*' -C "$REPO_SRC" config --get remote.origin.url 2>/dev/null || true)"
	[ -n "$REPO_URL" ] || die "cannot infer the clone URL; pass --repo-url <url>"
fi
if [ -d "$APP_DIR/.git" ]; then
	say "checkout exists"
	as_op git -C "$APP_DIR" fetch --tags --prune origin
else
	say "cloning $REPO_URL (the URL must be readable without a prompt; use a deploy key or HTTPS token)"
	run install -d -o "$OP_USER" -g "$OP_USER" "$APP_DIR"
	as_op git clone "$REPO_URL" "$APP_DIR"
fi
if [ -z "$TAG" ]; then
	TAG="$(git -c safe.directory='*' -C "$APP_DIR" describe --tags --abbrev=0 2>/dev/null || true)"
	if [ -z "$TAG" ] && [ "$DRY_RUN" -eq 1 ] && [ ! -d "$APP_DIR/.git" ]; then
		TAG="<newest-tag>"
		say "no clone yet in dry-run; a real run would use the newest tag"
	fi
	[ -n "$TAG" ] || die "no tag in the clone and no --tag given; push a release tag first"
	[ "$TAG" = "<newest-tag>" ] || say "no --tag given, using the newest tag: $TAG"
fi
as_op git -C "$APP_DIR" checkout --detach "refs/tags/$TAG"
say "checked out $TAG"

step "Environment file (no values printed)"
if [ ! -f "$DEPLOY_DIR/.env" ]; then
	as_op bash -c "cd '$DEPLOY_DIR' && cp .env.example .env && chmod 600 .env"
	say "created from .env.example"
else
	say "deploy/.env exists; keeping it"
fi
# Fill generated secrets only; owner values and their placeholders are untouched.
run runuser -u "$OP_USER" -- bash "$DEPLOY_DIR/scripts/generate-secrets.sh"

if [ "$SKIP_DEPLOY" -eq 1 ]; then
	printf '\nStopped before deploy (--skip-deploy). Next: sudo -u %s %s/scripts/deploy.sh %s\n' \
		"$OP_USER" "$DEPLOY_DIR" "$TAG"
	exit 0
fi

if [ "$DRY_RUN" -eq 0 ]; then
	# Friendly pre-check before deploy.sh refuses. Names only, never values.
	# APP_TAG is excluded: deploy.sh exports it from the tag argument.
	missing="$(grep -nE '^(PUBLIC_HOST|PLATFORM_SIGNUP_CHALLENGE|PLATFORM_TURNSTILE_SECRET_KEY|NEXT_PUBLIC_TURNSTILE_SITE_KEY|PLATFORM_GOOGLE_CLIENT_ID|PLATFORM_GOOGLE_CLIENT_SECRET|PLATFORM_SMTP_HOST|PLATFORM_SMTP_USERNAME|PLATFORM_SMTP_PASSWORD|PLATFORM_SMTP_FROM|BACKUP_AGE_RECIPIENT|BACKUP_RCLONE_REMOTE)=' "$DEPLOY_DIR/.env" \
		| grep -E 'REPLACE_WITH_|example\.invalid|=$' | cut -d: -f2 | cut -d= -f1 | paste -sd ' ' - || true)"
	if [ -n "$missing" ]; then
		printf '\nOwner values still needed in %s (names only):\n   %s\n' "$DEPLOY_DIR/.env" "$missing"
		printf 'Fill them as described in docs/operations/ENV_VARIABLES.md, then re-run this script.\n'
		exit 3
	fi
	say "owner values present"
fi

step "Deploy $TAG"
as_op bash -c "cd '$DEPLOY_DIR' && bash ./scripts/deploy.sh '$TAG'"

step "Smoke check through Caddy"
if [ -f "$DEPLOY_DIR/.env" ]; then
	public_host="$(sed -n 's/^PUBLIC_HOST=//p' "$DEPLOY_DIR/.env" | tr -d '\r')"
else
	public_host="<PUBLIC_HOST>"
fi
as_op bash -c "cd '$DEPLOY_DIR' && bash ./scripts/smoke-check.sh 'https://$public_host'"

if [ "$DRY_RUN" -eq 1 ]; then
	printf '\nDry run finished. Nothing was changed.\n'
	exit 0
fi

printf '\nDone. %s is deployed on %s.\n' "$TAG" "$public_host"
printf 'Next: browser walk-through for the CSP, Turnstile, Google and real mail (docs/operations/CSP_SMOKE.md).\n'
