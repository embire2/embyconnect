#!/bin/bash

echo "================================================"
echo "EmbyConnect Quick Deployment to emby.openweb.live"
echo "================================================"
echo ""

# Create a deployment archive
echo "Creating deployment archive..."

# Build the application first
npm run build

# Create deployment directory
rm -rf deployment-package
mkdir -p deployment-package

# Copy all necessary files
cp -r dist deployment-package/
cp -r public deployment-package/
cp -r node_modules deployment-package/
cp package.json deployment-package/
cp package-lock.json deployment-package/
cp .env deployment-package/
cp nginx.conf deployment-package/
cp embyconnect.service deployment-package/

# Create required directories
mkdir -p deployment-package/data
mkdir -p deployment-package/logs

# Create the archive
tar -czf embyconnect-deploy.tar.gz deployment-package/

echo "✅ Deployment archive created: embyconnect-deploy.tar.gz"
echo ""
echo "================================================"
echo "DEPLOYMENT INSTRUCTIONS FOR emby.openweb.live"
echo "================================================"
echo ""
echo "1. TRANSFER THE ARCHIVE TO YOUR SERVER:"
echo "   scp embyconnect-deploy.tar.gz root@emby.openweb.live:/tmp/"
echo ""
echo "2. SSH INTO YOUR SERVER:"
echo "   ssh root@emby.openweb.live"
echo ""
echo "3. ON THE SERVER, RUN THESE COMMANDS:"
echo ""
echo "   # Extract the files"
echo "   cd /opt"
echo "   tar -xzf /tmp/embyconnect-deploy.tar.gz"
echo "   mv deployment-package embyconnect"
echo "   cd embyconnect"
echo ""
echo "   # Install as systemd service"
echo "   cp embyconnect.service /etc/systemd/system/"
echo "   systemctl daemon-reload"
echo "   systemctl enable embyconnect"
echo "   systemctl start embyconnect"
echo ""
echo "   # Setup Nginx (if not already configured)"
echo "   cp nginx.conf /etc/nginx/sites-available/emby.openweb.live"
echo "   ln -s /etc/nginx/sites-available/emby.openweb.live /etc/nginx/sites-enabled/"
echo "   "
echo "   # Get SSL certificate (if not already done)"
echo "   certbot --nginx -d emby.openweb.live"
echo "   "
echo "   # Reload nginx"
echo "   nginx -t && systemctl reload nginx"
echo ""
echo "4. CHECK STATUS:"
echo "   systemctl status embyconnect"
echo "   curl http://localhost:3000/api/health"
echo ""
echo "5. ACCESS YOUR DASHBOARD:"
echo "   https://emby.openweb.live"
echo "   Login: ceo@openweb.co.za"
echo "   Password: Maniac20!"
echo ""
echo "================================================"
