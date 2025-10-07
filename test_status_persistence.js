const fetch = require('node-fetch');

async function testStatusPersistence() {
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

  // Get seasons (simulating series expansion)
  console.log('2️⃣ Getting seasons (simulating series expansion)...');
  const seasonsRes = await fetch(`https://emby.openweb.live/api/emby/series/${bondiRescue.Id}/seasons`, {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  const seasons = await seasonsRes.json();
  console.log(`Found ${seasons.length} seasons\n`);

  // Get Season 1
  const season1 = seasons.find(s => s.IndexNumber === 1);
  const seasonIds = seasons.map(s => s.Id);

  // Initial check WITH series name (like expansion does)
  console.log('3️⃣ Initial check with series name (expansion behavior)...');
  const checkWithNameRes = await fetch('https://emby.openweb.live/api/emby2/check-items', {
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

  const checkWithName = await checkWithNameRes.json();
  console.log(`Season 1 status WITH series name: ${checkWithName[season1.Id] ? '✅ ON Emby 2' : '❌ NOT on Emby 2'}\n`);

  // Wait 2 seconds
  console.log('⏳ Waiting 2 seconds...\n');
  await new Promise(resolve => setTimeout(resolve, 2000));

  // Check WITHOUT series name (what the old useEffect was doing)
  console.log('4️⃣ Check WITHOUT series name (old useEffect behavior - now removed)...');
  const checkWithoutNameRes = await fetch('https://emby.openweb.live/api/emby2/check-items', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      itemIds: [season1.Id]
      // No seriesName provided
    })
  });

  const checkWithoutName = await checkWithoutNameRes.json();
  console.log(`Season 1 status WITHOUT series name: ${checkWithoutName[season1.Id] ? '✅ ON Emby 2' : '❌ NOT on Emby 2'}\n`);

  // Summary
  console.log('📊 === SUMMARY ===');
  console.log('With series name (correct): Season 1 is', checkWithName[season1.Id] ? 'ON Emby 2 ✅' : 'NOT on Emby 2 ❌');
  console.log('Without series name (incorrect): Season 1 is', checkWithoutName[season1.Id] ? 'ON Emby 2 ✅' : 'NOT on Emby 2 ❌');
  console.log('\n✅ The fix removes the automatic useEffect that was calling without series name');
  console.log('✅ Status will now only be checked when expanding a series, with the correct context');
}

testStatusPersistence().catch(console.error);