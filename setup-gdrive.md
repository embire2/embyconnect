# Google Drive Setup Instructions

## Manual Setup Required

Since Google Drive authentication requires OAuth2 browser authentication, you'll need to set this up manually.

### Step 1: Configure rclone on your local machine

1. On your local computer (not this server), install rclone:
   ```bash
   curl https://rclone.org/install.sh | sudo bash
   ```

2. Run rclone config:
   ```bash
   rclone config
   ```

3. Follow these steps:
   - Choose `n` for new remote
   - Name it: `gdrive-crime`
   - Choose `drive` for Google Drive
   - Leave client_id and client_secret blank (press Enter)
   - Choose `1` for full access
   - Leave root_folder_id blank
   - Leave service_account_file blank
   - Choose `n` for advanced config
   - Choose `y` to use auto config
   - Complete the browser authentication with ceo@openweb.email
   - Choose the team drive if applicable, or press Enter for personal drive
   - Confirm the configuration

### Step 2: Copy configuration to server

1. On your local machine, find the rclone config:
   ```bash
   cat ~/.config/rclone/rclone.conf
   ```

2. Copy the [gdrive-crime] section

3. On the server, create the rclone config:
   ```bash
   mkdir -p ~/.config/rclone
   nano ~/.config/rclone/rclone.conf
   ```

4. Paste the configuration

### Step 3: Mount the drive

Run this command on the server:
```bash
sudo rclone mount gdrive-crime:EmbyLibraryLive/Crime /mnt/gdrive-crime \
  --allow-other \
  --allow-non-empty \
  --daemon \
  --vfs-cache-mode writes \
  --vfs-cache-max-size 10G \
  --log-file=/var/log/rclone-gdrive.log
```

### Step 4: Create systemd service for auto-mount

Create `/etc/systemd/system/rclone-gdrive.service`:
```ini
[Unit]
Description=RClone Google Drive Mount
After=network-online.target
Wants=network-online.target

[Service]
Type=notify
ExecStart=/usr/bin/rclone mount gdrive-crime:EmbyLibraryLive/Crime /mnt/gdrive-crime \
  --allow-other \
  --allow-non-empty \
  --vfs-cache-mode writes \
  --vfs-cache-max-size 10G \
  --log-file=/var/log/rclone-gdrive.log
ExecStop=/bin/fusermount -u /mnt/gdrive-crime
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
```

Then enable it:
```bash
sudo systemctl daemon-reload
sudo systemctl enable rclone-gdrive
sudo systemctl start rclone-gdrive
```