require('dotenv').config();
const axios = require('axios');

async function testUserSearch() {
  const EMBY2_URL = process.env.EMBY2_URL;
  const EMBY2_API_KEY = process.env.EMBY2_API_KEY;

  console.log('🔍 === TESTING USER CONTEXT SEARCH ===\n');

  try {
    // 1. Get users
    console.log('1️⃣ Getting users from Emby 2...');
    const usersRes = await axios.get(`${EMBY2_URL}/Users?api_key=${EMBY2_API_KEY}`);

    if (!usersRes.data || usersRes.data.length === 0) {
      console.log('❌ No users found');
      return;
    }

    const user = usersRes.data[0];
    console.log(`Found user: ${user.Name} (ID: ${user.Id})\n`);

    // 2. Search with user context
    console.log('2️⃣ Searching for "Bondi Rescue" with user context...');
    const searchUrl = `${EMBY2_URL}/Users/${user.Id}/Items?SearchTerm=Bondi%20Rescue&IncludeItemTypes=Series&Fields=Name,ProductionYear&api_key=${EMBY2_API_KEY}`;
    const searchRes = await axios.get(searchUrl);

    console.log(`Found ${searchRes.data.Items?.length || 0} results\n`);

    if (searchRes.data.Items && searchRes.data.Items.length > 0) {
      searchRes.data.Items.forEach(item => {
        console.log(`   - "${item.Name}" (${item.ProductionYear || 'N/A'}) - ID: ${item.Id}`);
      });
    }

    // 3. Try without search term to see all series
    console.log('\n3️⃣ Getting all series with user context (first 10)...');
    const allSeriesUrl = `${EMBY2_URL}/Users/${user.Id}/Items?IncludeItemTypes=Series&Fields=Name&Limit=10&SortBy=Name&api_key=${EMBY2_API_KEY}`;
    const allSeriesRes = await axios.get(allSeriesUrl);

    if (allSeriesRes.data.Items) {
      console.log(`Total series available: ${allSeriesRes.data.TotalRecordCount || allSeriesRes.data.Items.length}`);
      console.log('\nFirst 10 series:');
      allSeriesRes.data.Items.forEach(item => {
        console.log(`   - ${item.Name}`);
      });
    }

    // 4. Search for "Bondi" only
    console.log('\n4️⃣ Searching for just "Bondi"...');
    const bondiUrl = `${EMBY2_URL}/Users/${user.Id}/Items?SearchTerm=Bondi&IncludeItemTypes=Series&Fields=Name&api_key=${EMBY2_API_KEY}`;
    const bondiRes = await axios.get(bondiUrl);

    if (bondiRes.data.Items && bondiRes.data.Items.length > 0) {
      console.log(`Found ${bondiRes.data.Items.length} results:`);
      bondiRes.data.Items.forEach(item => {
        console.log(`   - "${item.Name}"`);
      });
    } else {
      console.log('No results for "Bondi"');
    }

  } catch (error) {
    console.error('Error:', error.message);
    if (error.response) {
      console.error('Status:', error.response.status);
      console.error('Data:', error.response.data);
    }
  }
}

testUserSearch().catch(console.error);