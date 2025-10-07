const axios = require('axios');

async function triggerSync() {
  try {
    // First, get the auth token
    console.log('Logging in...');
    const loginResponse = await axios.post('https://emby.openweb.live/api/auth/login', {
      username: 'ceo@openweb.co.za',
      password: 'Maniac20!'
    });
    
    const token = loginResponse.data.token;
    console.log('✅ Login successful');
    
    // Now trigger content discovery with force flag
    console.log('\nStarting fresh content discovery...');
    const discoverResponse = await axios.post(
      'https://emby.openweb.live/api/sync/discover',
      { force: true },
      {
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        }
      }
    );
    
    console.log('✅ Content discovery started:', discoverResponse.data.message);
    
    // Check sync status
    console.log('\nChecking sync status...');
    const statusResponse = await axios.get(
      'https://emby.openweb.live/api/sync/status',
      {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      }
    );
    
    console.log('Current sync status:');
    console.log('- Total items:', statusResponse.data.stats.total);
    console.log('- Enabled items:', statusResponse.data.stats.enabled);
    console.log('- Synced items:', statusResponse.data.stats.synced);
    
    if (statusResponse.data.latestJob) {
      console.log('\nLatest sync job:');
      console.log('- Status:', statusResponse.data.latestJob.status);
      console.log('- Items processed:', statusResponse.data.latestJob.items_processed);
      console.log('- Items total:', statusResponse.data.latestJob.items_total);
    }
    
  } catch (error) {
    console.error('Error:', error.response?.data || error.message);
  }
}

triggerSync();