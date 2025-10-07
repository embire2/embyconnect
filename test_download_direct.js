const fetch = require('node-fetch');

async function testDownloadDirect() {
  // Get fresh token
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

  // Search for Bondi Rescue Season 2 (which is not on Emby 2)
  console.log('1️⃣ Searching for Bondi Rescue...');
  const searchRes = await fetch('https://emby.openweb.live/api/emby/search?query=Bondi%20Rescue', {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  const searchResults = await searchRes.json();
  const bondiRescue = searchResults.find(r => r.Name === 'Bondi Rescue' && r.Type === 'Series');

  if (!bondiRescue) {
    console.log('❌ Bondi Rescue not found');
    return;
  }

  console.log(`✅ Found Bondi Rescue (ID: ${bondiRescue.Id})\n`);

  // Get seasons
  console.log('2️⃣ Getting seasons...');
  const seasonsRes = await fetch(`https://emby.openweb.live/api/emby/series/${bondiRescue.Id}/seasons`, {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  const seasons = await seasonsRes.json();
  const season2 = seasons.find(s => s.IndexNumber === 2);

  if (!season2) {
    console.log('❌ Season 2 not found');
    return;
  }

  console.log(`✅ Found Season 2 (ID: ${season2.Id})\n`);

  // Try to download Season 2
  console.log('3️⃣ Attempting to download Season 2...');
  const downloadRes = await fetch('https://emby.openweb.live/api/downloads/batch', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      items: [{
        Id: season2.Id,
        Name: season2.Name,
        Type: 'Season',
        SeriesName: 'Bondi Rescue',
        IndexNumber: 2
      }],
      targetDrive: '/mnt/emby-realitytv'
    })
  });

  console.log(`Response status: ${downloadRes.status} ${downloadRes.statusText}`);

  const result = await downloadRes.json();
  console.log('\nResponse:', JSON.stringify(result, null, 2));

  if (!downloadRes.ok) {
    console.log(`\n❌ Download failed: ${result.error || 'Unknown error'}`);

    // Check PM2 logs
    console.log('\n4️⃣ Checking server logs...');
    const { exec } = require('child_process');
    exec('pm2 logs embyconnect --lines 10 --nostream | grep -E "ERROR|error|fail" | tail -5', (err, stdout) => {
      if (stdout) {
        console.log('Recent errors:', stdout);
      }
    });
  } else {
    console.log('\n✅ Download initiated successfully!');
  }
}

testDownloadDirect().catch(console.error);