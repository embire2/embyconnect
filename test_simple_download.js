const fetch = require('node-fetch');

async function testSimpleDownload() {
  console.log('🎬 === TESTING SIMPLIFIED DOWNLOAD ===\n');

  // 1. Login
  const loginRes = await fetch('https://emby.openweb.live/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'ceo@openweb.co.za',
      password: 'Maniac20!'
    })
  });

  const { token } = await loginRes.json();
  console.log('✅ Logged in\n');

  // 2. Search for a simple movie
  console.log('1️⃣ Searching for movies with "Love" in title...');
  const searchRes = await fetch('https://emby.openweb.live/api/emby/search?query=Love', {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  const searchResults = await searchRes.json();
  const movie = searchResults.find(r => r.Type === 'Movie' && r.MediaSources && r.MediaSources.length > 0);

  if (!movie) {
    console.log('❌ No movie with MediaSources found');
    return;
  }

  console.log(`✅ Found movie: ${movie.Name}`);
  console.log(`   ID: ${movie.Id}`);
  console.log(`   Has MediaSources: ${movie.MediaSources ? 'Yes' : 'No'}\n`);

  // 3. Try to download it with full item data
  console.log('2️⃣ Attempting download with full item data...');
  const downloadRes = await fetch('https://emby.openweb.live/api/downloads/batch', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      items: [movie],  // Pass the full movie object with MediaSources
      targetDrive: '/mnt/emby-realitytv'
    })
  });

  const result = await downloadRes.json();

  if (!downloadRes.ok) {
    console.log(`\n❌ Download failed: ${result.error || 'Unknown error'}`);
  } else {
    console.log('\n✅ Response received!');
    console.log(`Message: ${result.message}`);
    console.log('\nResults:', JSON.stringify(result.results, null, 2));

    // Check if actually queued
    const queued = result.results.filter(r => r.status === 'queued');
    if (queued.length > 0) {
      console.log(`\n🎉 Successfully queued ${queued.length} download(s)!`);
      console.log(`📁 File will be saved to: /mnt/emby-realitytv/${movie.Name}.mp4`);

      // Check download status
      console.log('\n3️⃣ Checking download status...');
      const statusRes = await fetch('https://emby.openweb.live/api/downloads/active', {
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (statusRes.ok) {
        const downloads = await statusRes.json();
        const ourDownload = downloads.find(d => d.itemId === movie.Id);
        if (ourDownload) {
          console.log(`Download status: ${ourDownload.status}`);
          console.log(`Progress: ${ourDownload.progress}%`);
        }
      }
    }
  }
}

testSimpleDownload().catch(console.error);