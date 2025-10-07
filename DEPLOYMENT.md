# EmbyConnect Deployment Guide for emby.openweb.live

## Configuration Complete ✅

Your EmbyConnect system is configured and ready for deployment with:
- **Emby Server 1**: https://29265.brr.savethecdn.com/
- **Emby Server 2**: http://emby2.wrightliving.co.za:8096/
- **Admin Dashboard**: https://emby.openweb.live
- **Admin Login**: ceo@openweb.co.za / Maniac20!

## Current Status

The system is currently running locally and has:
- ✅ Successfully connected to both Emby servers
- ✅ Created proxy library on Emby Server 2
- ✅ Auto-sync enabled (every 30 minutes)
- ✅ Admin dashboard ready at http://localhost:3000

## Deployment Options

### Option 1: Traditional Server Deployment

1. **Prepare deployment package**:
   ```bash
   ./deploy.sh
   ```

2. **Upload to your server**:
   ```bash
   scp -r deployment/* user@emby.openweb.live:/opt/embyconnect/
   ```

3. **On the server, install as systemd service**:
   ```bash
   sudo cp /opt/embyconnect/embyconnect.service /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable embyconnect
   sudo systemctl start embyconnect
   ```

4. **Configure Nginx**:
   ```bash
   sudo cp nginx.conf /etc/nginx/sites-available/emby.openweb.live
   sudo ln -s /etc/nginx/sites-available/emby.openweb.live /etc/nginx/sites-enabled/
   sudo nginx -t
   sudo systemctl reload nginx
   ```

### Option 2: Docker Deployment

1. **Build and run with Docker Compose**:
   ```bash
   docker-compose up -d
   ```

2. **Or build manually**:
   ```bash
   docker build -t embyconnect .
   docker run -d \
     --name embyconnect \
     -p 3000:3000 \
     -v $(pwd)/data:/app/data \
     -v $(pwd)/logs:/app/logs \
     -v $(pwd)/.env:/app/.env:ro \
     --restart unless-stopped \
     embyconnect
   ```

### Option 3: PM2 Deployment

1. **Install PM2 globally**:
   ```bash
   npm install -g pm2
   ```

2. **Start with PM2**:
   ```bash
   pm2 start dist/index.js --name embyconnect
   pm2 save
   pm2 startup
   ```

## SSL Certificate Setup

For https://emby.openweb.live, you'll need SSL certificates:

```bash
sudo certbot --nginx -d emby.openweb.live
```

Or manually specify in nginx.conf:
- Update ssl_certificate path
- Update ssl_certificate_key path

## First Time Setup

1. **Access the dashboard**: https://emby.openweb.live
2. **Login with**: ceo@openweb.co.za / Maniac20!
3. **Discover Content**: Click "Discover Content" on the dashboard
4. **Enable Content**: Go to Content page and enable items to sync
5. **Run Sync**: Click "Run Sync" to start synchronization

## Monitoring

- **Check service status**: `sudo systemctl status embyconnect`
- **View logs**: `sudo journalctl -u embyconnect -f`
- **Docker logs**: `docker logs -f embyconnect`
- **PM2 logs**: `pm2 logs embyconnect`

## API Endpoints

The dashboard will be available at https://emby.openweb.live with these features:
- `/` - Admin Dashboard
- `/content` - Browse and manage content
- `/sync-jobs` - Monitor sync history
- `/settings` - Change password

## Troubleshooting

1. **Cannot connect to Emby servers**:
   - Verify API keys are correct
   - Check firewall rules
   - Ensure servers are accessible from deployment server

2. **Database errors**:
   - Ensure /opt/embyconnect/data directory has write permissions
   - Check disk space

3. **Nginx 502 error**:
   - Verify EmbyConnect service is running
   - Check port 3000 is not blocked

## Support

- Logs are stored in `./logs/`
- Database is at `./data/embyconnect.db`
- Health check: https://emby.openweb.live/api/health