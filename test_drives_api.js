const fetch = require('node-fetch');

async function testDrivesAPI() {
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

  // Test drives endpoint
  console.log('🔍 === TESTING DRIVES API ===\n');

  console.log('1️⃣ Getting available drives...');
  const drivesRes = await fetch('https://emby.openweb.live/api/drives/available', {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  if (!drivesRes.ok) {
    console.error(`Failed: ${drivesRes.status} ${drivesRes.statusText}`);
    const error = await drivesRes.text();
    console.error('Error:', error);
    return;
  }

  const drives = await drivesRes.json();
  console.log(`Found ${drives.length} drives:\n`);

  drives.forEach(drive => {
    const status = drive.available ? '✅' : '❌';
    console.log(`${status} ${drive.name}`);
    console.log(`   Path: ${drive.path}`);
    console.log(`   Type: ${drive.type}`);
    if (drive.freeSpace) {
      const free = (drive.freeSpace / 1024 / 1024 / 1024).toFixed(2);
      const total = (drive.totalSpace / 1024 / 1024 / 1024).toFixed(2);
      console.log(`   Space: ${free} GB free / ${total} GB total`);
    }
    console.log();
  });

  // Test download with drive selection
  console.log('2️⃣ Testing download with drive selection...');

  // Search for something to download
  const searchRes = await fetch('https://emby.openweb.live/api/emby/search?query=test', {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  const searchResults = await searchRes.json();
  const testItem = searchResults.find(r => r.Type === 'Movie') || searchResults[0];

  if (!testItem) {
    console.log('No test item found to download');
    return;
  }

  console.log(`\nTest item: ${testItem.Name} (${testItem.Type})`);

  // Get first available drive
  const targetDrive = drives.find(d => d.available)?.path;

  if (!targetDrive) {
    console.log('❌ No available drives for download');
    return;
  }

  console.log(`Selected drive: ${targetDrive}\n`);

  // Test download endpoint
  console.log('3️⃣ Testing download batch endpoint...');
  const downloadRes = await fetch('https://emby.openweb.live/api/downloads/batch', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      items: [{ Id: testItem.Id, Name: testItem.Name, Type: testItem.Type }],
      targetDrive
    })
  });

  if (!downloadRes.ok) {
    const error = await downloadRes.json();
    console.error(`❌ Download failed: ${error.error}`);
    return;
  }

  const result = await downloadRes.json();
  console.log('✅ Download initiated successfully!');
  console.log(`Message: ${result.message}`);
  console.log('Results:', result.results);
}

testDrivesAPI().catch(console.error);