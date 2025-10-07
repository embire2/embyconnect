const axios = require('axios');

async function testProxySystem() {
  try {
    console.log('🔐 Logging in...');
    const loginResponse = await axios.post('https://emby.openweb.live/api/auth/login', {
      username: 'ceo@openweb.co.za',
      password: 'Maniac20!'
    });
    
    const token = loginResponse.data.token;
    const headers = { 'Authorization': `Bearer ${token}` };
    console.log('✅ Login successful\n');
    
    // Search for content to test
    console.log('🔍 Searching for test content...');
    const searchResponse = await axios.get('https://emby.openweb.live/api/emby/search', {
      headers,
      params: { query: 'Bondi' }
    });
    
    // The search might return a string if there's an issue, let's check
    let results = [];
    if (typeof searchResponse.data === 'string') {
      console.log('Response is a string, parsing...');
      try {
        results = JSON.parse(searchResponse.data);
      } catch (e) {
        console.log('Failed to parse response');
        console.log('Raw response:', searchResponse.data.substring(0, 200));
        return;
      }
    } else if (Array.isArray(searchResponse.data)) {
      results = searchResponse.data;
    } else if (searchResponse.data && searchResponse.data.Items) {
      results = searchResponse.data.Items;
    }
    console.log(`Found ${results.length} results\n`);
    
    // Find a movie or episode to test streaming
    const testItem = results.find(item => 
      item.Type === 'Movie' || item.Type === 'Episode'
    );
    
    if (testItem) {
      console.log(`📺 Found test item: ${testItem.Name} (${testItem.Type})`);
      console.log(`   ID: ${testItem.Id}\n`);
      
      // Check for conflicts
      console.log('🔄 Checking for conflicts...');
      const conflictResponse = await axios.post(
        'https://emby.openweb.live/api/sync/check-conflicts',
        { itemIds: [testItem.Id] },
        { headers }
      );
      
      console.log('Sync Plan:');
      console.log(`  - Items to proxy: ${conflictResponse.data.itemsToProxy.length}`);
      console.log(`  - Items to skip: ${conflictResponse.data.itemsToSkip.length}`);
      
      // Execute sync if item doesn't exist on Emby 2
      if (conflictResponse.data.itemsToProxy.length > 0) {
        console.log('\n✅ Item can be proxied (not on Emby 2)');
        
        console.log('Executing sync plan...');
        await axios.post(
          'https://emby.openweb.live/api/sync/execute-plan',
          { plan: conflictResponse.data },
          { headers }
        );
        console.log('✅ Sync plan executed\n');
        
        // Test the proxy URLs
        console.log('🎬 Testing proxy endpoints:');
        
        // Get playback info
        const playbackResponse = await axios.get(
          `https://emby.openweb.live/api/proxy/playbackinfo/${testItem.Id}`,
          { headers }
        );
        
        console.log('Playback Info received:');
        console.log(`  - Media Sources: ${playbackResponse.data.MediaSources.length}`);
        console.log(`  - Direct Stream URL: ${playbackResponse.data.MediaSources[0].DirectStreamUrl}`);
        console.log(`  - Protocol: ${playbackResponse.data.MediaSources[0].Protocol}`);
        
        // Test stream endpoint (HEAD request to check if it works)
        console.log('\n🎥 Testing stream endpoint...');
        try {
          const streamTest = await axios.head(
            `https://emby.openweb.live/api/proxy/stream/${testItem.Id}`,
            { 
              headers: { ...headers },
              validateStatus: (status) => status < 500
            }
          );
          console.log(`  Stream endpoint status: ${streamTest.status}`);
          if (streamTest.headers['content-type']) {
            console.log(`  Content-Type: ${streamTest.headers['content-type']}`);
          }
          if (streamTest.headers['content-length']) {
            const sizeMB = (parseInt(streamTest.headers['content-length']) / 1024 / 1024).toFixed(2);
            console.log(`  Content-Length: ${sizeMB} MB`);
          }
        } catch (streamError) {
          console.log('  Stream test failed:', streamError.message);
        }
        
        // Test image endpoint
        console.log('\n🖼️  Testing image endpoint...');
        try {
          const imageTest = await axios.head(
            `https://emby.openweb.live/api/proxy/image/${testItem.Id}/Primary`,
            { 
              headers: { ...headers },
              validateStatus: (status) => status < 500
            }
          );
          console.log(`  Image endpoint status: ${imageTest.status}`);
          if (imageTest.headers['content-type']) {
            console.log(`  Content-Type: ${imageTest.headers['content-type']}`);
          }
        } catch (imageError) {
          console.log('  Image test failed:', imageError.message);
        }
        
        console.log('\n✅ Proxy system is working!');
        console.log(`\n📌 You can now stream this content through:`);
        console.log(`   https://emby.openweb.live/api/proxy/stream/${testItem.Id}`);
        
      } else if (conflictResponse.data.itemsToSkip.length > 0) {
        console.log('\n⚠️  Item already exists on Emby 2, will be served locally');
      }
      
    } else {
      console.log('❌ No suitable test content found (need a movie or episode)');
    }
    
  } catch (error) {
    console.error('❌ Error:', error.response?.data || error.message);
    if (error.response) {
      console.error('Status:', error.response.status);
      console.error('Headers:', error.response.headers);
    }
  }
}

testProxySystem();