const axios = require('axios');

async function testSmartSync() {
  try {
    console.log('🔐 Logging in...');
    const loginResponse = await axios.post('https://emby.openweb.live/api/auth/login', {
      username: 'ceo@openweb.co.za',
      password: 'Maniac20!'
    });
    
    const token = loginResponse.data.token;
    const headers = { 'Authorization': `Bearer ${token}` };
    console.log('✅ Login successful\n');
    
    // Search for Bondi Vet
    console.log('🔍 Searching for "Bondi Vet"...');
    const searchResponse = await axios.get('https://emby.openweb.live/api/emby/search', {
      headers,
      params: { query: 'Bondi Vet' }
    });
    
    console.log('Response type:', typeof searchResponse.data);
    console.log('Is array?', Array.isArray(searchResponse.data));
    if (searchResponse.data && typeof searchResponse.data === 'object') {
      console.log('Keys:', Object.keys(searchResponse.data));
    }
    
    const results = Array.isArray(searchResponse.data) ? searchResponse.data : (searchResponse.data.Items || []);
    console.log(`Found ${results.length} results\n`);
    
    // Find the series
    const bondiSeries = results.find(item => 
      item.Type === 'Series' && item.Name.includes('Bondi')
    );
    
    if (bondiSeries) {
      console.log(`📺 Found series: ${bondiSeries.Name} (ID: ${bondiSeries.Id})`);
      
      // Get seasons
      console.log('\n📂 Getting seasons...');
      const seasonsResponse = await axios.get(
        `https://emby.openweb.live/api/emby/series/${bondiSeries.Id}/seasons`,
        { headers }
      );
      
      console.log(`Found ${seasonsResponse.data.length} seasons:`);
      seasonsResponse.data.forEach(season => {
        console.log(`  - ${season.Name} (Index: ${season.IndexNumber})`);
      });
      
      // Test conflict checking - let's check if Season 1 exists on both servers
      if (seasonsResponse.data.length > 0) {
        const season1 = seasonsResponse.data[0];
        console.log(`\n🔄 Checking for conflicts for ${season1.Name}...`);
        
        const conflictResponse = await axios.post(
          'https://emby.openweb.live/api/sync/check-conflicts',
          { itemIds: [season1.Id] },
          { headers }
        );
        
        console.log('\n📊 Sync Plan:');
        console.log(`  - Items to proxy: ${conflictResponse.data.itemsToProxy.length}`);
        console.log(`  - Items to skip (already on Emby 2): ${conflictResponse.data.itemsToSkip.length}`);
        
        if (conflictResponse.data.conflicts.length > 0) {
          console.log('\n⚠️  Conflicts detected:');
          conflictResponse.data.conflicts.forEach(conflict => {
            console.log(`  - ${conflict.item.Name}: ${conflict.recommendation}`);
          });
        }
      }
    } else {
      console.log('❌ Bondi Vet series not found');
      console.log('Available series:');
      searchResponse.data
        .filter(item => item.Type === 'Series')
        .forEach(series => console.log(`  - ${series.Name}`));
    }
    
  } catch (error) {
    console.error('❌ Error:', error.response?.data || error.message);
    if (error.response?.status === 404) {
      console.error('API endpoint not found. Make sure the server is running with the latest code.');
    }
  }
}

testSmartSync();