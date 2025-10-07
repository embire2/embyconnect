require('dotenv').config();
const axios = require('axios');

async function testLibrarySearch() {
  const EMBY2_URL = process.env.EMBY2_URL;
  const EMBY2_API_KEY = process.env.EMBY2_API_KEY;

  console.log('🔍 === TESTING LIBRARY SEARCH ===\n');

  try {
    // 1. Get users
    const usersRes = await axios.get(`${EMBY2_URL}/Users?api_key=${EMBY2_API_KEY}`);
    const user = usersRes.data[0];
    console.log(`Using user: ${user.Name} (ID: ${user.Id})\n`);

    // 2. Get user's libraries/views
    console.log('1️⃣ Getting user views/libraries...');
    const viewsUrl = `${EMBY2_URL}/Users/${user.Id}/Views?api_key=${EMBY2_API_KEY}`;
    const viewsRes = await axios.get(viewsUrl);

    if (viewsRes.data.Items) {
      console.log(`Found ${viewsRes.data.Items.length} libraries:`);
      viewsRes.data.Items.forEach(lib => {
        console.log(`   - "${lib.Name}" (${lib.CollectionType || 'mixed'}) - ID: ${lib.Id}`);
      });
    }

    // 3. Find TV/Series libraries
    const tvLibraries = viewsRes.data.Items.filter(lib =>
      lib.CollectionType === 'tvshows' ||
      lib.Name.toLowerCase().includes('tv') ||
      lib.Name.toLowerCase().includes('series') ||
      lib.Name.toLowerCase().includes('reality')
    );

    console.log(`\n2️⃣ Found ${tvLibraries.length} potential TV libraries:`);
    tvLibraries.forEach(lib => {
      console.log(`   - "${lib.Name}"`);
    });

    // 4. Search for Bondi Rescue in each TV library
    console.log('\n3️⃣ Searching for "Bondi Rescue" in each TV library...');

    for (const lib of tvLibraries) {
      console.log(`\n   Checking "${lib.Name}" (ID: ${lib.Id})...`);

      // Get series in this library
      const seriesUrl = `${EMBY2_URL}/Users/${user.Id}/Items?ParentId=${lib.Id}&IncludeItemTypes=Series&Fields=Name&api_key=${EMBY2_API_KEY}`;
      const seriesRes = await axios.get(seriesUrl);

      if (seriesRes.data.Items && seriesRes.data.Items.length > 0) {
        console.log(`   Found ${seriesRes.data.Items.length} series in this library`);

        // Look for Bondi
        const bondiSeries = seriesRes.data.Items.filter(s =>
          s.Name.toLowerCase().includes('bondi')
        );

        if (bondiSeries.length > 0) {
          console.log(`   ✅ FOUND Bondi series:`);
          bondiSeries.forEach(s => {
            console.log(`      - "${s.Name}" (ID: ${s.Id})`);
          });
        } else {
          // Show first 5 series as reference
          console.log(`   First 5 series in this library:`);
          seriesRes.data.Items.slice(0, 5).forEach(s => {
            console.log(`      - ${s.Name}`);
          });
        }
      } else {
        console.log(`   No series found in this library`);
      }
    }

    // 5. Try recursive search with proper parameters
    console.log('\n4️⃣ Trying recursive search with IncludeItemTypes=Series...');
    const recursiveUrl = `${EMBY2_URL}/Users/${user.Id}/Items?Recursive=true&IncludeItemTypes=Series&SearchTerm=Bondi&Fields=Name,Path&api_key=${EMBY2_API_KEY}`;
    const recursiveRes = await axios.get(recursiveUrl);

    if (recursiveRes.data.Items && recursiveRes.data.Items.length > 0) {
      console.log(`Found ${recursiveRes.data.Items.length} results:`);
      recursiveRes.data.Items.forEach(item => {
        console.log(`   - "${item.Name}" (ID: ${item.Id})`);
      });
    } else {
      console.log('No results found with recursive search');
    }

  } catch (error) {
    console.error('Error:', error.message);
    if (error.response) {
      console.error('Status:', error.response.status);
    }
  }
}

testLibrarySearch().catch(console.error);