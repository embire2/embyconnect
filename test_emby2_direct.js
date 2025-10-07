require('dotenv').config();
const axios = require('axios');

async function testEmby2Direct() {
  const EMBY2_URL = process.env.EMBY2_URL;
  const EMBY2_API_KEY = process.env.EMBY2_API_KEY;

  console.log('🔍 === DIRECT EMBY 2 CHECK ===\n');
  console.log('Emby 2 URL:', EMBY2_URL);

  // Search for Bondi Rescue on Emby 2
  console.log('\n1️⃣ Searching for "Bondi Rescue" on Emby 2...');
  try {
    const searchUrl = `${EMBY2_URL}/Items?SearchTerm=Bondi%20Rescue&IncludeItemTypes=Series&Fields=BasicSyncInfo&Limit=50&api_key=${EMBY2_API_KEY}`;
    const searchRes = await axios.get(searchUrl);

    console.log(`Found ${searchRes.data.Items?.length || 0} results`);

    if (searchRes.data.Items && searchRes.data.Items.length > 0) {
      searchRes.data.Items.forEach(item => {
        console.log(`\n   Series: "${item.Name}"`);
        console.log(`   ID: ${item.Id}`);
        console.log(`   Type: ${item.Type}`);
      });

      // Check for exact match
      const bondiRescue = searchRes.data.Items.find(item =>
        item.Name.toLowerCase() === 'bondi rescue' ||
        item.Name.toLowerCase().includes('bondi rescue')
      );

      if (bondiRescue) {
        console.log(`\n✅ Found Bondi Rescue on Emby 2!`);
        console.log(`   Exact name: "${bondiRescue.Name}"`);

        // Get seasons for this series
        console.log('\n2️⃣ Getting seasons for Bondi Rescue on Emby 2...');
        const seasonsUrl = `${EMBY2_URL}/Items?ParentId=${bondiRescue.Id}&IncludeItemTypes=Season&Fields=IndexNumber&api_key=${EMBY2_API_KEY}`;
        const seasonsRes = await axios.get(seasonsUrl);

        console.log(`Found ${seasonsRes.data.Items?.length || 0} seasons:`);
        if (seasonsRes.data.Items) {
          seasonsRes.data.Items.forEach(season => {
            console.log(`   Season ${season.IndexNumber}: ${season.Name} (ID: ${season.Id})`);
          });

          const hasSeason1 = seasonsRes.data.Items.some(s => s.IndexNumber === 1);
          console.log(`\n   Season 1 exists: ${hasSeason1 ? '✅ YES' : '❌ NO'}`);
        }
      } else {
        console.log('\n❌ No exact match for "Bondi Rescue" found');
      }
    } else {
      console.log('❌ No series found with search term "Bondi Rescue"');
    }

    // Try alternative searches
    console.log('\n3️⃣ Trying alternative searches...');
    const alternatives = ['Bondi', 'Rescue'];
    for (const term of alternatives) {
      const altUrl = `${EMBY2_URL}/Items?SearchTerm=${term}&IncludeItemTypes=Series&Fields=Name&Limit=10&api_key=${EMBY2_API_KEY}`;
      const altRes = await axios.get(altUrl);
      if (altRes.data.Items && altRes.data.Items.length > 0) {
        console.log(`\n   Search for "${term}" found:`);
        altRes.data.Items.slice(0, 3).forEach(item => {
          console.log(`   - ${item.Name}`);
        });
      }
    }

  } catch (error) {
    console.error('Error:', error.message);
    if (error.response) {
      console.error('Response status:', error.response.status);
    }
  }
}

testEmby2Direct().catch(console.error);