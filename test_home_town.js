const fetch = require('node-fetch');

async function testHomeTown() {
  console.log('🏠 === TESTING HOME TOWN DOWNLOAD ===\n');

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

  // 2. Search for Home Town
  console.log('1️⃣ Searching for "Home Town"...');
  const searchRes = await fetch('https://emby.openweb.live/api/emby/search?query=Home%20Town', {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  const searchResults = await searchRes.json();
  console.log(`Found ${searchResults.length} results\n`);

  // Find the series
  const homeTown = searchResults.find(r =>
    r.Name && r.Name.toLowerCase().includes('home town') && r.Type === 'Series'
  );

  if (!homeTown) {
    console.log('❌ Home Town series not found');
    console.log('Available series:');
    searchResults.filter(r => r.Type === 'Series').forEach(s => {
      console.log(`  - ${s.Name} (ID: ${s.Id})`);
    });
    return;
  }

  console.log(`✅ Found Home Town: ${homeTown.Name} (ID: ${homeTown.Id})\n`);

  // 3. Get seasons
  console.log('2️⃣ Getting seasons...');
  const seasonsRes = await fetch(`https://emby.openweb.live/api/emby/series/${homeTown.Id}/seasons`, {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  const seasons = await seasonsRes.json();
  console.log(`Found ${seasons.length} seasons:\n`);

  seasons.forEach(s => {
    console.log(`  Season ${s.IndexNumber}: ${s.Name} (${s.ChildCount || 0} episodes) - ID: ${s.Id}`);
  });

  // Select first season
  const season1 = seasons.find(s => s.IndexNumber === 1) || seasons[0];

  if (!season1) {
    console.log('\n❌ No seasons found');
    return;
  }

  console.log(`\nSelected: ${season1.Name} (ID: ${season1.Id})\n`);

  // 4. Get available drives
  console.log('3️⃣ Getting available drives...');
  const drivesRes = await fetch('https://emby.openweb.live/api/drives/available', {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  const drives = await drivesRes.json();
  const targetDrive = drives.find(d => d.available && d.path.includes('emby-realitytv'))?.path ||
                      drives.find(d => d.available)?.path;

  if (!targetDrive) {
    console.log('❌ No available drives');
    return;
  }

  console.log(`Selected drive: ${targetDrive}\n`);

  // 5. Prepare download item with all necessary data
  const downloadItem = {
    Id: season1.Id,
    Name: season1.Name,
    Type: 'Season',
    SeriesName: homeTown.Name,
    IndexNumber: season1.IndexNumber,
    ChildCount: season1.ChildCount,
    SeriesId: homeTown.Id
  };

  console.log('4️⃣ Initiating download...');
  console.log('Download item:', JSON.stringify(downloadItem, null, 2));

  // 6. Call download batch endpoint
  const downloadRes = await fetch('https://emby.openweb.live/api/downloads/batch', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      items: [downloadItem],
      targetDrive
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

    // Check PM2 logs for detailed info
    console.log('\n5️⃣ Checking server logs for details...');
    const { exec } = require('child_process');
    setTimeout(() => {
      exec('pm2 logs embyconnect --lines 30 --nostream | grep -E "ADD DOWNLOAD|Processing item|Stream URL|ERROR|FAILED" | tail -20', (err, stdout) => {
        if (stdout) {
          console.log('\n📋 Server logs:');
          console.log(stdout);
        }
      });
    }, 1000);
  }
}

testHomeTown().catch(console.error);