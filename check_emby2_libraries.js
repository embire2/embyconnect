require('dotenv').config();
const axios = require('axios');

async function checkEmby2Libraries() {
  const EMBY2_URL = process.env.EMBY2_URL;
  const EMBY2_API_KEY = process.env.EMBY2_API_KEY;

  console.log('📚 === CHECKING EMBY 2 LIBRARIES ===\n');
  console.log('URL:', EMBY2_URL);

  try {
    // 1. Get user info first
    console.log('1️⃣ Getting user info...');
    const usersUrl = `${EMBY2_URL}/Users?api_key=${EMBY2_API_KEY}`;
    const usersRes = await axios.get(usersUrl);

    if (usersRes.data && usersRes.data.length > 0) {
      const user = usersRes.data[0];
      console.log(`   User: ${user.Name} (ID: ${user.Id})\n`);

      // 2. Get libraries for this user
      console.log('2️⃣ Getting libraries...');
      const viewsUrl = `${EMBY2_URL}/Users/${user.Id}/Views?api_key=${EMBY2_API_KEY}`;
      const viewsRes = await axios.get(viewsUrl);

      if (viewsRes.data.Items) {
        console.log(`Found ${viewsRes.data.Items.length} libraries:`);
        viewsRes.data.Items.forEach(lib => {
          console.log(`   - ${lib.Name} (${lib.CollectionType || 'Unknown'}) - ID: ${lib.Id}`);
        });

        // 3. Check each library for series
        console.log('\n3️⃣ Checking for series in each library...');
        for (const lib of viewsRes.data.Items) {
          if (lib.CollectionType === 'tvshows' || lib.Name.toLowerCase().includes('tv') || lib.Name.toLowerCase().includes('series')) {
            console.log(`\n   Checking "${lib.Name}"...`);
            const itemsUrl = `${EMBY2_URL}/Users/${user.Id}/Items?ParentId=${lib.Id}&IncludeItemTypes=Series&Fields=Name&api_key=${EMBY2_API_KEY}`;
            const itemsRes = await axios.get(itemsUrl);

            if (itemsRes.data.Items && itemsRes.data.Items.length > 0) {
              console.log(`   Found ${itemsRes.data.Items.length} series`);

              // Look for Bondi Rescue
              const bondi = itemsRes.data.Items.find(s =>
                s.Name.toLowerCase().includes('bondi')
              );

              if (bondi) {
                console.log(`   ✅ FOUND: "${bondi.Name}" - ID: ${bondi.Id}`);

                // Get seasons
                const seasonsUrl = `${EMBY2_URL}/Users/${user.Id}/Items?ParentId=${bondi.Id}&IncludeItemTypes=Season&Fields=IndexNumber&api_key=${EMBY2_API_KEY}`;
                const seasonsRes = await axios.get(seasonsUrl);
                if (seasonsRes.data.Items) {
                  const seasonNumbers = seasonsRes.data.Items.map(s => s.IndexNumber);
                  console.log(`   Has seasons: ${seasonNumbers.join(', ')}`);
                }
              }

              // Show first few series as reference
              console.log(`   First 5 series in this library:`);
              itemsRes.data.Items.slice(0, 5).forEach(s => {
                console.log(`      - ${s.Name}`);
              });
            }
          }
        }
      }
    }

    // 4. Try direct item lookup
    console.log('\n4️⃣ Trying direct search with user context...');
    if (usersRes.data && usersRes.data.length > 0) {
      const user = usersRes.data[0];
      const searchUrl = `${EMBY2_URL}/Users/${user.Id}/Items?SearchTerm=Bondi&IncludeItemTypes=Series&Fields=Name&api_key=${EMBY2_API_KEY}`;
      const searchRes = await axios.get(searchUrl);

      if (searchRes.data.Items && searchRes.data.Items.length > 0) {
        console.log(`   Found ${searchRes.data.Items.length} results for "Bondi":`);
        searchRes.data.Items.forEach(s => {
          console.log(`   - "${s.Name}" (ID: ${s.Id})`);
        });
      } else {
        console.log('   No results for "Bondi"');
      }
    }

  } catch (error) {
    console.error('Error:', error.message);
    if (error.response) {
      console.error('Status:', error.response.status);
      console.error('Data:', error.response.data);
    }
  }
}

checkEmby2Libraries().catch(console.error);