#!/bin/bash

echo "================================"
echo "EmbyConnect Production Deployment"
echo "Target: https://emby.openweb.live"
echo "================================"
echo ""

# Build the application
echo "Building application..."
npm run build

if [ $? -ne 0 ]; then
    echo "Build failed!"
    exit 1
fi

echo "✓ Build successful"
echo ""

# Create deployment package
echo "Creating deployment package..."
mkdir -p deployment
cp -r dist deployment/
cp -r public deployment/
cp -r node_modules deployment/
cp package.json deployment/
cp .env deployment/
cp embyconnect.service deployment/
mkdir -p deployment/data
mkdir -p deployment/logs

echo "✓ Deployment package created"
echo ""

echo "================================"
echo "Deployment Ready!"
echo "================================"
echo ""
echo "Next steps for deployment to emby.openweb.live:"
echo ""
echo "1. Copy the deployment folder to your server:"
echo "   scp -r deployment/* user@emby.openweb.live:/opt/embyconnect/"
echo ""
echo "2. On the server, install the systemd service:"
echo "   sudo cp /opt/embyconnect/embyconnect.service /etc/systemd/system/"
echo "   sudo systemctl daemon-reload"
echo "   sudo systemctl enable embyconnect"
echo "   sudo systemctl start embyconnect"
echo ""
echo "3. Configure nginx for emby.openweb.live (see nginx.conf)"
echo ""
echo "Dashboard will be available at: https://emby.openweb.live"
echo "Login: ceo@openweb.co.za"
echo ""
