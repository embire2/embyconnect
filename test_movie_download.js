const fetch = require('node-fetch');

async function testMovieDownload() {
  console.log('🎬 === TESTING MOVIE DOWNLOAD ===\n');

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

  // 2. Get latest movies
  console.log('1️⃣ Getting latest movies...');
  const moviesRes = await fetch('https://emby.openweb.live/api/movies/latest', {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  const movies = await moviesRes.json();
  console.log(`Found ${movies.length} movies\n`);

  // Pick a random movie
  const testMovie = movies[Math.floor(Math.random() * 10)];
  console.log(`Selected movie: ${testMovie.Name} (${testMovie.ProductionYear || 'N/A'})`);
  console.log(`ID: ${testMovie.Id}\n`);

  // 3. Try to download it
  console.log('2️⃣ Attempting download...');
  const downloadRes = await fetch('https://emby.openweb.live/api/downloads/batch', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      items: [{
        Id: testMovie.Id,
        Name: testMovie.Name,
        Type: 'Movie'
      }],
      targetDrive: '/mnt/emby-realitytv'
    })
  });

  const result = await downloadRes.json();

  if (!downloadRes.ok) {
    console.log(`\n❌ Download failed: ${result.error || 'Unknown error'}`);
    console.log('Full response:', JSON.stringify(result, null, 2));
  } else {
    console.log('\n✅ Response received!');
    console.log(`Message: ${result.message}`);
    console.log('\nResults:', JSON.stringify(result.results, null, 2));

    // Analyze results
    const queued = result.results.filter(r => r.status === 'queued');
    const skipped = result.results.filter(r => r.status === 'skipped');
    const failed = result.results.filter(r => r.status === 'failed');

    console.log(`\n📊 Summary:`);
    console.log(`   Queued: ${queued.length} items`);
    console.log(`   Skipped: ${skipped.length} items`);
    console.log(`   Failed: ${failed.length} items`);

    if (skipped.length > 0) {
      console.log('\n⚠️ Skipped items:');
      skipped.forEach(s => {
        console.log(`   - ${s.itemId}: ${s.reason}`);
      });
    }

    if (failed.length > 0) {
      console.log('\n❌ Failed items:');
      failed.forEach(f => {
        console.log(`   - ${f.itemId}: ${f.error}`);
      });
    }

    if (queued.length > 0) {
      console.log('\n✅ Successfully queued for download!');
      console.log(`📁 File will be saved to: /mnt/emby-realitytv/${testMovie.Name}.mp4`);
    }
  }
}

testMovieDownload().catch(console.error);