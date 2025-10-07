const fetch = require('node-fetch');

async function debugBondiRescue() {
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

  console.log('🔍 === DEBUGGING BONDI RESCUE ===\n');

  // 1. Search for Bondi Rescue on Emby 1
  console.log('1️⃣ Searching for Bondi Rescue on Emby 1...');
  const searchRes = await fetch('https://emby.openweb.live/api/emby/search?query=Bondi%20Rescue', {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  const searchResults = await searchRes.json();
  const bondiRescue = searchResults.find(r => r.Name === 'Bondi Rescue' && r.Type === 'Series');

  if (!bondiRescue) {
    console.log('❌ Bondi Rescue not found in search results');
    return;
  }

  console.log(`✅ Found Bondi Rescue on Emby 1`);
  console.log(`   ID: ${bondiRescue.Id}`);
  console.log(`   Name: ${bondiRescue.Name}`);
  console.log(`   Type: ${bondiRescue.Type}\n`);

  // 2. Get seasons from Emby 1
  console.log('2️⃣ Getting seasons from Emby 1...');
  const seasonsRes = await fetch(`https://emby.openweb.live/api/emby/series/${bondiRescue.Id}/seasons`, {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  const seasons = await seasonsRes.json();
  console.log(`Found ${seasons.length} seasons on Emby 1:`);

  const season1 = seasons.find(s => s.IndexNumber === 1);
  if (season1) {
    console.log(`\n   Season 1 details:`);
    console.log(`   - ID: ${season1.Id}`);
    console.log(`   - Name: ${season1.Name}`);
    console.log(`   - IndexNumber: ${season1.IndexNumber}`);
    console.log(`   - Episodes: ${season1.ChildCount || 0}`);
  }

  // 3. Check what Emby 2 has for Bondi Rescue
  console.log('\n3️⃣ Checking Bondi Rescue on Emby 2 directly...');

  // First, let's make a direct check
  const checkRes = await fetch('https://emby.openweb.live/api/emby2/check-items', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      itemIds: season1 ? [season1.Id] : [],
      seriesName: 'Bondi Rescue'
    })
  });

  if (checkRes.ok) {
    const status = await checkRes.json();
    console.log('Check API response:', JSON.stringify(status, null, 2));

    if (season1) {
      console.log(`\n   Season 1 status: ${status[season1.Id] ? '✅ On Emby 2' : '❌ NOT on Emby 2'}`);
    }
  }

  // 4. Let's check the series directly on Emby 2
  console.log('\n4️⃣ Checking if series exists on Emby 2...');
  const checkSeriesRes = await fetch('https://emby.openweb.live/api/emby/series/check-seasons', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      seriesName: 'Bondi Rescue',
      seasons: seasons.slice(0, 3) // Check first 3 seasons
    })
  });

  if (checkSeriesRes.ok) {
    const seriesCheck = await checkSeriesRes.json();
    console.log('Series check response:', JSON.stringify(seriesCheck, null, 2));
  }

  // 5. Check server logs for what's happening
  console.log('\n5️⃣ Summary:');
  console.log('   - Bondi Rescue Season 1 should be marked as existing on Emby 2');
  console.log('   - If showing as not on Emby 2, the checking logic needs fixing');
  console.log('   - Check PM2 logs for detailed server-side debugging');
}

debugBondiRescue().catch(console.error);