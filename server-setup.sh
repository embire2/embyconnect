#!/bin/bash

# EmbyConnect Server Setup Script
# Run this on your emby.openweb.live server

set -e

echo "======================================"
echo "EmbyConnect Server Installation"
echo "======================================"

# Check if running as root
if [ "$EUID" -ne 0 ]; then 
   echo "Please run as root (use sudo)"
   exit 1
fi

# Install Node.js if not present
if ! command -v node &> /dev/null; then
    echo "Installing Node.js..."
    curl -fsSL https://deb.nodesource.com/setup_18.x | bash -
    apt-get install -y nodejs
fi

# Install nginx if not present
if ! command -v nginx &> /dev/null; then
    echo "Installing Nginx..."
    apt-get update
    apt-get install -y nginx
fi

# Install certbot if not present
if ! command -v certbot &> /dev/null; then
    echo "Installing Certbot..."
    apt-get install -y certbot python3-certbot-nginx
fi

# Install PM2 globally
echo "Installing PM2..."
npm install -g pm2

# Stop any existing service
systemctl stop embyconnect 2>/dev/null || true
pm2 stop embyconnect 2>/dev/null || true

# Check if files are already in /opt/embyconnect
if [ ! -d "/opt/embyconnect" ]; then
    echo "❌ EmbyConnect files not found in /opt/embyconnect"
    echo "Please first copy the deployment files to /opt/embyconnect"
    exit 1
fi

cd /opt/embyconnect

# Set permissions
chown -R www-data:www-data /opt/embyconnect
chmod -R 755 /opt/embyconnect

# Start with PM2
echo "Starting EmbyConnect with PM2..."
sudo -u www-data pm2 start dist/index.js --name embyconnect
sudo -u www-data pm2 save

# Setup PM2 to start on boot
pm2 startup systemd -u www-data --hp /home/www-data
systemctl enable pm2-www-data

# Configure Nginx
echo "Configuring Nginx..."
cat > /etc/nginx/sites-available/emby.openweb.live << 'EOF'
server {
    listen 80;
    server_name emby.openweb.live;
    
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        client_max_body_size 100M;
    }
}
EOF

# Enable site
ln -sf /etc/nginx/sites-available/emby.openweb.live /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default

# Test and reload nginx
nginx -t
systemctl reload nginx

# Get SSL certificate
echo "Setting up SSL certificate..."
certbot --nginx -d emby.openweb.live --non-interactive --agree-tos --email ceo@openweb.co.za --redirect

# Final check
sleep 3
if curl -f http://localhost:3000/api/health > /dev/null 2>&1; then
    echo ""
    echo "✅ ======================================"
    echo "✅ EmbyConnect Successfully Installed!"
    echo "✅ ======================================"
    echo ""
    echo "Dashboard: https://emby.openweb.live"
    echo "Login: ceo@openweb.co.za"
    echo "Password: Maniac20!"
    echo ""
    echo "Commands:"
    echo "  pm2 status        - Check status"
    echo "  pm2 logs embyconnect - View logs"
    echo "  pm2 restart embyconnect - Restart service"
else
    echo "⚠️  Service may still be starting. Check with: pm2 logs embyconnect"
fi