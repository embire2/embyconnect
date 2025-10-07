const fetch = require('node-fetch');

async function testFullDownloadFlow() {
  console.log('🎬 === TESTING FULL DOWNLOAD FLOW ===\n');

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

  // 2. Search for content
  console.log('1️⃣ Searching for Mountain Men...');
  const searchRes = await fetch('https://emby.openweb.live/api/emby/search?query=Mountain%20Men', {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  const searchResults = await searchRes.json();
  const mountainMen = searchResults.find(r => r.Name === 'Mountain Men' && r.Type === 'Series');

  if (!mountainMen) {
    console.log('❌ Mountain Men not found');
    return;
  }

  console.log(`✅ Found Mountain Men (ID: ${mountainMen.Id})\n`);

  // 3. Get seasons
  console.log('2️⃣ Getting seasons...');
  const seasonsRes = await fetch(`https://emby.openweb.live/api/emby/series/${mountainMen.Id}/seasons`, {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  const seasons = await seasonsRes.json();
  console.log(`Found ${seasons.length} seasons\n`);

  // Find a season that's not on Emby 2 (let's try Season 5)
  const season5 = seasons.find(s => s.IndexNumber === 5);

  if (!season5) {
    console.log('❌ Season 5 not found');
    return;
  }

  console.log(`Selected Season 5: ${season5.Name} (ID: ${season5.Id})\n`);

  // 4. Get available drives
  console.log('3️⃣ Getting available drives...');
  const drivesRes = await fetch('https://emby.openweb.live/api/drives/available', {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  const drives = await drivesRes.json();
  console.log(`Found ${drives.length} drives`);

  // Select a drive with good space
  const targetDrive = drives.find(d => d.available && d.path.includes('emby-realitytv'))?.path ||
                      drives.find(d => d.available)?.path;

  if (!targetDrive) {
    console.log('❌ No available drives');
    return;
  }

  console.log(`Selected drive: ${targetDrive}\n`);

  // 5. Simulate frontend preparing items (with proper SeriesName)
  const itemsToDownload = [{
    Id: season5.Id,
    Name: season5.Name,
    Type: 'Season',
    SeriesName: 'Mountain Men',  // This is critical!
    IndexNumber: season5.IndexNumber,
    ChildCount: season5.ChildCount
  }];

  console.log('4️⃣ Initiating download...');
  console.log('Items to download:', JSON.stringify(itemsToDownload, null, 2));

  // 6. Call download batch endpoint
  const downloadRes = await fetch('https://emby.openweb.live/api/downloads/batch', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      items: itemsToDownload,
      targetDrive
    })
  });

  const result = await downloadRes.json();

  if (!downloadRes.ok) {
    console.log(`\n❌ Download failed: ${result.error || 'Unknown error'}`);
    console.log('Full response:', JSON.stringify(result, null, 2));
  } else {
    console.log('\n✅ Download initiated successfully!');
    console.log(`Message: ${result.message}`);

    // Show what was queued
    const queued = result.results.filter(r => r.status === 'queued');
    const skipped = result.results.filter(r => r.status === 'skipped');
    const failed = result.results.filter(r => r.status === 'failed');

    console.log(`\n📊 Results:`);
    console.log(`   Queued: ${queued.length} items`);
    console.log(`   Skipped: ${skipped.length} items`);
    console.log(`   Failed: ${failed.length} items`);

    if (failed.length > 0) {
      console.log('\n❌ Failed items:');
      failed.forEach(f => {
        console.log(`   - ${f.itemId}: ${f.error}`);
      });
    }

    // Check the target path that would be created
    console.log(`\n📁 Files will be saved to:`);
    console.log(`   ${targetDrive}/Mountain Men/Season 5/`);
  }
}

testFullDownloadFlow().catch(console.error);