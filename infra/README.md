# Infra

Master copies of WiseCall's server setup, so a server can be rebuilt from this repo.

- `nginx/` – sites for `app.wisecall.co`, `api.wisecall.co` and `wisecall.co`
- `systemd/` – journald size cap
- `install.sh` – copies these into `/etc`

The live server reads from `/etc`. After editing a file here:

```bash
bash infra/install.sh              # dry run: shows what would change
sudo bash infra/install.sh --apply # installs, tests and reloads nginx
```

`--apply` also runs `scripts/install-firewall-reboot-grace.sh`, which owns the SSH grace-window units.

Later: servers as code (Terraform or Ansible), Docker, monitoring and alerts.
