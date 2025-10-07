#!/bin/bash

echo "================================"
echo "EmbyConnect Installation Script"
echo "================================"
echo ""

# Check if Node.js is installed
if ! command -v node &> /dev/null; then
    echo "Node.js is not installed. Please install Node.js 18+ first."
    echo "Visit: https://nodejs.org/"
    exit 1
fi

# Check Node.js version
NODE_VERSION=$(node -v | cut -d'v' -f2 | cut -d'.' -f1)
if [ "$NODE_VERSION" -lt 18 ]; then
    echo "Node.js version 18+ is required. Current version: $(node -v)"
    exit 1
fi

echo "✓ Node.js $(node -v) detected"
echo ""

# Install dependencies
echo "Installing dependencies..."
npm install

if [ $? -ne 0 ]; then
    echo "Failed to install dependencies"
    exit 1
fi

echo "✓ Dependencies installed"
echo ""

# Create .env file if it doesn't exist
if [ ! -f .env ]; then
    echo "Creating .env configuration file..."
    cp .env.example .env
    echo "✓ .env file created"
    echo ""
    echo "IMPORTANT: Please edit the .env file with your Emby server details:"
    echo "  - EMBY1_URL: Your source Emby server URL"
    echo "  - EMBY1_API_KEY: API key for source server"
    echo "  - EMBY2_URL: Your destination Emby server URL"
    echo "  - EMBY2_API_KEY: API key for destination server"
    echo "  - ADMIN_USERNAME: Admin dashboard username"
    echo "  - ADMIN_PASSWORD: Admin dashboard password"
    echo "  - JWT_SECRET: Random secret for JWT tokens"
    echo ""
else
    echo "✓ .env file already exists"
    echo ""
fi

# Create necessary directories
echo "Creating directories..."
mkdir -p data logs
echo "✓ Directories created"
echo ""

# Build the application
echo "Building application..."
npm run build

if [ $? -ne 0 ]; then
    echo "Failed to build application"
    exit 1
fi

echo "✓ Application built successfully"
echo ""

echo "================================"
echo "Installation Complete!"
echo "================================"
echo ""
echo "Next steps:"
echo "1. Edit the .env file with your Emby server configuration"
echo "2. Start the application:"
echo "   - Development: npm run dev"
echo "   - Production: npm start"
echo "3. Access the admin dashboard at http://localhost:3000"
echo ""
echo "For production deployment:"
echo "- Use PM2: pm2 start dist/index.js --name embyconnect"
echo "- Or use the included systemd service file"
echo ""