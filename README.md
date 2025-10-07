# EmbyConnect - Emby Server Content Bridge

> Current Version: **1.2.0**

EmbyConnect allows you to bridge content between two Emby servers, making content from Emby Server 1 appear as if it's locally available on Emby Server 2, with a web-based admin dashboard for managing the synchronization.

## Features

- **Content Discovery**: Automatically discover and catalog content from Emby Server 1
- **Selective Sync**: Choose which content to make available on Emby Server 2
- **Admin Dashboard**: Web-based interface for managing content synchronization
- **Real-time Sync Status**: Monitor synchronization progress and job history
- **Secure Authentication**: JWT-based authentication for the admin dashboard
- **Auto-sync**: Schedule automatic content synchronization at regular intervals

## Prerequisites

- Node.js 18+ and npm
- Two Emby servers with API access enabled
- API keys for both Emby servers

## Installation

1. Clone the repository:
```bash
git clone https://github.com/yourusername/embyconnect.git
cd embyconnect
```

2. Install dependencies:
```bash
npm install
```

3. Copy the environment file and configure it:
```bash
cp .env.example .env
```

4. Edit `.env` with your Emby server details:
```env
# Emby Server 1 (Source Server)
EMBY1_URL=http://your-emby-server1.com:8096
EMBY1_API_KEY=your_api_key_here

# Emby Server 2 (Destination Server)  
EMBY2_URL=http://your-emby-server2.com:8096
EMBY2_API_KEY=your_api_key_here

# Admin Dashboard Configuration
PORT=3000
ADMIN_USERNAME=admin
ADMIN_PASSWORD=changeme
JWT_SECRET=your_jwt_secret_key_here

# Database
DATABASE_PATH=./data/embyconnect.db

# Sync Configuration
SYNC_INTERVAL_MINUTES=30
ENABLE_AUTO_SYNC=true
```

## Getting Emby API Keys

1. Log into your Emby server web interface as an administrator
2. Go to Settings → Advanced → API Keys
3. Click "New API Key"
4. Enter a name for the application (e.g., "EmbyConnect")
5. Copy the generated API key

## Running the Application

### Development Mode

```bash
# Start the backend server
npm run dev

# In another terminal, start the frontend
npm run dev:frontend
```

### Production Mode

```bash
# Build the application
npm run build

# Start the server
npm start
```

The admin dashboard will be available at `http://localhost:3000`

## Usage

1. **Login**: Access the dashboard and login with the credentials configured in `.env`

2. **Discover Content**: Click "Discover Content" to scan Emby Server 1 for available media

3. **Enable Content**: Browse the content library and toggle which items to sync

4. **Run Sync**: Click "Run Sync" to synchronize enabled content to Emby Server 2

5. **Monitor Progress**: View sync jobs and their status in the Sync Jobs page

## Deployment

### Using PM2

```bash
# Install PM2 globally
npm install -g pm2

# Build the application
npm run build

# Start with PM2
pm2 start dist/index.js --name embyconnect

# Save PM2 configuration
pm2 save
pm2 startup
```

### Using Docker

```dockerfile
FROM node:18-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --only=production

COPY . .
RUN npm run build

EXPOSE 3000

CMD ["node", "dist/index.js"]
```

### Nginx Configuration for emby.openweb.live

```nginx
server {
    listen 80;
    server_name emby.openweb.live;
    return 301 https://$server_name$request_uri;
}

server {
    listen 443 ssl http2;
    server_name emby.openweb.live;

    ssl_certificate /path/to/ssl/cert.pem;
    ssl_certificate_key /path/to/ssl/key.pem;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

## API Endpoints

- `POST /api/auth/login` - Authenticate and receive JWT token
- `GET /api/content` - Get all synced content
- `POST /api/content/:id/toggle` - Enable/disable content sync
- `DELETE /api/content/:id` - Remove content from sync list
- `POST /api/sync/discover` - Start content discovery
- `POST /api/sync/run` - Start synchronization
- `GET /api/sync/jobs` - Get sync job history
- `GET /api/sync/status` - Get current sync status

## Security Considerations

- Change default admin credentials immediately
- Use strong JWT secret
- Enable HTTPS in production
- Restrict API key permissions on Emby servers
- Regular backups of the database

## Troubleshooting

### Connection Issues
- Verify Emby server URLs are accessible
- Check API keys are valid
- Ensure firewall allows connections

### Sync Failures
- Check logs in `./logs` directory
- Verify Emby Server 2 has write permissions
- Ensure sufficient disk space

### Database Issues
- Database is stored in `./data/embyconnect.db`
- Delete database to reset (will lose all sync configuration)

## License

MIT
