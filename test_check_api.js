const fetch = require('node-fetch');

async function testCheckAPI() {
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

  // Search for Bondi Rescue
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
  console.log(`Found ${seasons.length} seasons\n`);

  // Get Season 1
  const season1 = seasons.find(s => s.IndexNumber === 1);
  if (!season1) {
    console.log('❌ Season 1 not found');
    return;
  }

  console.log(`Season 1 details:`);
  console.log(`  ID: ${season1.Id}`);
  console.log(`  Name: ${season1.Name}`);
  console.log(`  IndexNumber: ${season1.IndexNumber}`);
  console.log(`  Type: ${season1.Type || 'Season'}\n`);

  // Now test the check-items endpoint
  console.log('3️⃣ Testing /api/emby2/check-items with Season 1...');
  const checkRes = await fetch('https://emby.openweb.live/api/emby2/check-items', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      itemIds: [season1.Id],
      seriesName: 'Bondi Rescue'
    })
  });

  const checkResult = await checkRes.json();
  console.log('Check result:', JSON.stringify(checkResult, null, 2));

  const isOnEmby2 = checkResult[season1.Id];
  console.log(`\n✅ Final result: Season 1 is ${isOnEmby2 ? 'ON' : 'NOT on'} Emby 2`);

  if (!isOnEmby2) {
    console.log('\n⚠️  This is incorrect - Season 1 IS on Emby 2');
    console.log('The issue is that the API is trying to fetch season details from Emby 1');
    console.log('But the season ID from search results may not be directly fetchable');
  }
}

testCheckAPI().catch(console.error);