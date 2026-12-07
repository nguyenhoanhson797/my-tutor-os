#!/usr/bin/env bash
# Provision a fresh Ubuntu 24.04 VPS for My Tutor OS (the Vietnam move).
#
# Run as root on the new host. Each step checks the current state first and
# changes only what differs, so a second run on a finished host changes nothing.
#
#   1. operator user in sudo and docker, with NOPASSWD sudo (deploy.sh runs
#      `sudo -n` for install-watchdog.sh; a key-only account has no password)
#   2. your public key in authorized_keys; sshd keys only, root login off
#   3. ufw: deny incoming except 22, 80 and 443
#   4. fail2ban for sshd
#   5. unattended security upgrades
#   6. 2 GB swap file
#   7. timezone Asia/Ho_Chi_Minh
#   8. Docker Engine and the compose plugin, from Docker's apt repository
#   9. /opt/mtos owned by the operator user
#
# Holds no secrets. The public key is not secret; never put a private key here.
#
# Usage:
#   sudo deploy/vn/bootstrap.sh            set the placeholders below first
#   deploy/vn/bootstrap.sh --dry-run       print each action, change nothing

set -euo pipefail

# ---- Set these before a real run. A placeholder stops a real run. ----------
DEPLOY_USER="REPLACE_WITH_DEPLOY_USER"
DEPLOY_PUBKEY="REPLACE_WITH_SSH_PUBLIC_KEY"
# ----------------------------------------------------------------------------

TIMEZONE="Asia/Ho_Chi_Minh"
SWAP_MB=2048
DEPLOY_DIR="/opt/mtos"
DOCKER_KEY_FPR="9DC858229FC7DD38854AE2D88D81803C0EBFCD88"
DOCKER_KEYRING="/etc/apt/keyrings/docker.asc"
SSHD_DROPIN="/etc/ssh/sshd_config.d/10-mtos-hardening.conf"
SUDOERS_DROPIN="/etc/sudoers.d/90-mtos-deploy"
F2B_JAIL="/etc/fail2ban/jail.d/mtos-sshd.local"
PUBKEY_RE='^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com) [A-Za-z0-9+/=]+'

DRY_RUN=0
CHANGED=0
export DEBIAN_FRONTEND=noninteractive

usage() {
	cat <<'EOF'
Usage: sudo deploy/vn/bootstrap.sh [--dry-run]

  --dry-run   print each action and change nothing (root not needed)
  -h, --help  this text

Set DEPLOY_USER and DEPLOY_PUBKEY at the top of the script first.
EOF
}

say() { printf '   %s\n' "$*"; }
step() { printf '\n== %s\n' "$*"; }
warn() { printf 'WARNING: %s\n' "$*" >&2; }
die() {
	printf 'ERROR: %s\n' "$*" >&2
	exit 1
}

# Run a plain command, or print it in dry-run mode. Pipes and redirections
# need an explicit DRY_RUN check instead.
run() {
	if [ "$DRY_RUN" -eq 1 ]; then
		printf '   [dry-run] %s\n' "$*"
	else
		"$@"
	fi
}

# install_file <mode> <path>: content on stdin. Replaces the file only when the
# bytes differ and sets CHANGED=1 when it does.
install_file() {
	local mode="$1" path="$2" tmp
	tmp="$(mktemp)"
	cat >"$tmp"
	if [ -f "$path" ] && cmp -s "$tmp" "$path"; then
		say "ok: $path unchanged"
	elif [ "$DRY_RUN" -eq 1 ]; then
		printf '   [dry-run] write %s (mode %s)\n' "$path" "$mode"
	else
		install -m "$mode" -o root -g root "$tmp" "$path"
		CHANGED=1
		say "wrote $path"
	fi
	rm -f "$tmp"
}

# append_line <path> <line>: appends only when that exact line is missing.
append_line() {
	local path="$1" line="$2"
	if [ -f "$path" ] && grep -qxF -- "$line" "$path"; then
		say "ok: $path already has the line"
	elif [ "$DRY_RUN" -eq 1 ]; then
		printf '   [dry-run] append a line to %s\n' "$path"
	else
		printf '%s\n' "$line" >>"$path"
		say "appended a line to $path"
	fi
}

in_group() {
	case " $(id -nG "$1" 2>/dev/null) " in
	*" $2 "*) return 0 ;;
	*) return 1 ;;
	esac
}

docker_key_ok() {
	local fpr
	fpr="$(gpg --show-keys --with-colons "$DOCKER_KEYRING" 2>/dev/null | awk -F: '$1 == "fpr" { print $10; exit }')"
	[ "$fpr" = "$DOCKER_KEY_FPR" ]
}

preflight() {
	step "Preflight"
	if [ "$DRY_RUN" -eq 0 ] && [ "$(id -u)" -ne 0 ]; then
		die "run as root (sudo deploy/vn/bootstrap.sh), or use --dry-run"
	fi
	if [[ "$DEPLOY_USER" == *REPLACE_WITH_* ]] || [[ "$DEPLOY_PUBKEY" == *REPLACE_WITH_* ]]; then
		[ "$DRY_RUN" -eq 1 ] || die "DEPLOY_USER and DEPLOY_PUBKEY still hold placeholders"
		warn "placeholders are still set; the dry run shows them as they are"
	else
		[[ "$DEPLOY_USER" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || die "DEPLOY_USER must be a lowercase Unix name"
		[ "$DEPLOY_USER" != "root" ] || die "DEPLOY_USER must not be root"
		[[ "$DEPLOY_PUBKEY" =~ $PUBKEY_RE ]] || die "DEPLOY_PUBKEY must be one OpenSSH public key line"
	fi
	local os_id="" os_version=""
	if [ -r /etc/os-release ]; then
		os_id="$(sed -n 's/^ID=//p' /etc/os-release | tr -d '"')"
		os_version="$(sed -n 's/^VERSION_ID=//p' /etc/os-release | tr -d '"')"
	fi
	if [ "$os_id" != "ubuntu" ] || [ "$os_version" != "24.04" ]; then
		[ "$DRY_RUN" -eq 1 ] || die "this script targets Ubuntu 24.04 (found ${os_id:-unknown} ${os_version:-unknown})"
		warn "not Ubuntu 24.04 (found ${os_id:-unknown} ${os_version:-unknown}); the dry run continues"
	fi
	say "user=$DEPLOY_USER timezone=$TIMEZONE swap=${SWAP_MB}MB dir=$DEPLOY_DIR dry_run=$DRY_RUN"
}

packages() {
	step "Packages: base tools, fail2ban, unattended-upgrades"
	run apt-get update
	run apt-get install -y ca-certificates curl gnupg ufw fail2ban python3-systemd unattended-upgrades
	CHANGED=0
	install_file 0644 /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
	run systemctl enable --now unattended-upgrades
}

operator_user() {
	step "Operator user $DEPLOY_USER"
	if id -u "$DEPLOY_USER" >/dev/null 2>&1; then
		say "ok: user exists"
	else
		run adduser --disabled-password --gecos "" "$DEPLOY_USER"
	fi
	if in_group "$DEPLOY_USER" sudo; then
		say "ok: in group sudo"
	else
		run usermod -aG sudo "$DEPLOY_USER"
	fi
	if in_group "$DEPLOY_USER" docker; then
		say "ok: in group docker"
	else
		run usermod -aG docker "$DEPLOY_USER"
	fi

	local home="/home/$DEPLOY_USER"
	run install -d -m 0700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$home/.ssh"
	if [ "$DRY_RUN" -eq 0 ]; then
		touch "$home/.ssh/authorized_keys"
		chown "$DEPLOY_USER:$DEPLOY_USER" "$home/.ssh/authorized_keys"
		chmod 0600 "$home/.ssh/authorized_keys"
	fi
	append_line "$home/.ssh/authorized_keys" "$DEPLOY_PUBKEY"

	CHANGED=0
	local rule
	rule="$(mktemp)"
	printf '%s ALL=(ALL) NOPASSWD:ALL\n' "$DEPLOY_USER" >"$rule"
	if [ "$DRY_RUN" -eq 0 ]; then
		visudo -cf "$rule" >/dev/null || die "generated sudoers rule failed validation"
	fi
	install_file 0440 "$SUDOERS_DROPIN" <"$rule"
	rm -f "$rule"
}

sshd_keys_only() {
	step "SSH: keys only, root login off"
	CHANGED=0
	install_file 0644 "$SSHD_DROPIN" <<'EOF'
# Written by deploy/vn/bootstrap.sh. Ubuntu includes this directory before the
# main sshd_config, so these values win.
PermitRootLogin no
PasswordAuthentication no
KbdInteractivePassword no
PubkeyAuthentication yes
EOF
	if [ "$DRY_RUN" -eq 1 ]; then
		say "[dry-run] sshd -t, then reload ssh if the drop-in changed"
		return 0
	fi
	if ! sshd -t; then
		if [ "$CHANGED" -eq 1 ]; then
			rm -f "$SSHD_DROPIN"
			warn "removed $SSHD_DROPIN again; sshd is unchanged"
		fi
		die "sshd rejected its configuration; not reloading"
	fi
	if [ "$CHANGED" -eq 1 ]; then
		systemctl reload ssh
		say "reloaded ssh"
	fi
	say "Test a new login as $DEPLOY_USER before closing this session."
}

firewall() {
	step "Firewall: allow 22, 80 and 443"
	run ufw default deny incoming
	run ufw default allow outgoing
	run ufw allow 22/tcp
	run ufw allow 80/tcp
	run ufw allow 443/tcp
	if [ "$DRY_RUN" -eq 1 ]; then
		say "[dry-run] ufw --force enable (if not active)"
	elif [ "$(ufw status | sed -n 's/^Status: //p')" = "active" ]; then
		say "ok: ufw is active"
	else
		run ufw --force enable
	fi
}

fail2ban_setup() {
	step "fail2ban for sshd"
	CHANGED=0
	install_file 0644 "$F2B_JAIL" <<'EOF'
[sshd]
enabled = true
backend = systemd
maxretry = 5
findtime = 10m
bantime = 1h
EOF
	run systemctl enable --now fail2ban
	if [ "$CHANGED" -eq 1 ]; then
		run systemctl restart fail2ban
	fi
}

swap_setup() {
	step "Swap ${SWAP_MB} MB"
	if [ "$(swapon --show=NAME --noheadings 2>/dev/null)" = "/swapfile" ]; then
		say "ok: /swapfile is active"
	else
		if [ ! -f /swapfile ]; then
			run fallocate -l "${SWAP_MB}M" /swapfile
		fi
		run chmod 600 /swapfile
		run mkswap /swapfile
		run swapon /swapfile
	fi
	append_line /etc/fstab "/swapfile none swap sw 0 0"
}

timezone_setup() {
	step "Timezone $TIMEZONE"
	local current=""
	current="$(timedatectl show -p Timezone --value 2>/dev/null || true)"
	if [ "$current" = "$TIMEZONE" ]; then
		say "ok: timezone is $TIMEZONE"
	else
		run timedatectl set-timezone "$TIMEZONE"
	fi
}

docker_setup() {
	step "Docker Engine and compose plugin"
	run install -m 0755 -d /etc/apt/keyrings
	if [ "$DRY_RUN" -eq 1 ]; then
		say "[dry-run] fetch Docker's apt key if missing, and check fingerprint $DOCKER_KEY_FPR"
	elif [ ! -f "$DOCKER_KEYRING" ] || ! docker_key_ok; then
		curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o "$DOCKER_KEYRING"
		chmod a+r "$DOCKER_KEYRING"
		docker_key_ok || die "Docker apt key fingerprint mismatch; refusing to add the repository"
		say "installed Docker's apt key (fingerprint verified)"
	else
		say "ok: Docker's apt key present (fingerprint verified)"
	fi

	CHANGED=0
	install_file 0644 /etc/apt/sources.list.d/docker.list <<EOF
deb [arch=$(dpkg --print-architecture) signed-by=$DOCKER_KEYRING] https://download.docker.com/linux/ubuntu noble stable
EOF
	run apt-get update
	run apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
	run systemctl enable --now docker
}

deploy_dir() {
	step "Deploy directory $DEPLOY_DIR"
	run install -d -m 0755 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$DEPLOY_DIR"
}

main() {
	while [ "$#" -gt 0 ]; do
		case "$1" in
		--dry-run)
			DRY_RUN=1
			shift
			;;
		-h | --help)
			usage
			exit 0
			;;
		*)
			printf 'unknown argument: %s\n' "$1" >&2
			usage >&2
			exit 2
			;;
		esac
	done

	preflight
	packages
	operator_user
	sshd_keys_only
	firewall
	fail2ban_setup
	swap_setup
	timezone_setup
	docker_setup
	deploy_dir

	step "Done"
	if [ "$DRY_RUN" -eq 1 ]; then
		say "dry run: nothing was changed"
	else
		say "Provisioning finished. Test a new SSH login as $DEPLOY_USER before closing this session."
	fi
}

main "$@"
