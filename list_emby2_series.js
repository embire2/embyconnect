require('dotenv').config();
const axios = require('axios');

async function listEmby2Series() {
  const EMBY2_URL = process.env.EMBY2_URL;
  const EMBY2_API_KEY = process.env.EMBY2_API_KEY;

  console.log('📺 === LISTING ALL SERIES ON EMBY 2 ===\n');

  try {
    // Get all series from Emby 2
    const url = `${EMBY2_URL}/Items?IncludeItemTypes=Series&Fields=Name,ProductionYear&SortBy=Name&api_key=${EMBY2_API_KEY}`;
    const response = await axios.get(url);

    const series = response.data.Items || [];
    console.log(`Total series on Emby 2: ${series.length}\n`);

    // Look for Bondi or Rescue
    const bondiRelated = series.filter(s =>
      s.Name.toLowerCase().includes('bondi') ||
      s.Name.toLowerCase().includes('rescue')
    );

    if (bondiRelated.length > 0) {
      console.log('🎯 Found series with "Bondi" or "Rescue" in name:');
      bondiRelated.forEach(s => {
        console.log(`   - "${s.Name}" (${s.ProductionYear || 'N/A'}) - ID: ${s.Id}`);
      });

      // Check each one for seasons
      for (const show of bondiRelated) {
        console.log(`\n   Checking seasons for "${show.Name}"...`);
        const seasonsUrl = `${EMBY2_URL}/Items?ParentId=${show.Id}&IncludeItemTypes=Season&Fields=IndexNumber&api_key=${EMBY2_API_KEY}`;
        const seasonsRes = await axios.get(seasonsUrl);

        if (seasonsRes.data.Items && seasonsRes.data.Items.length > 0) {
          const seasonNumbers = seasonsRes.data.Items.map(s => s.IndexNumber).sort((a, b) => a - b);
          console.log(`   Has seasons: ${seasonNumbers.join(', ')}`);
        }
      }
    } else {
      console.log('❌ No series found with "Bondi" or "Rescue" in the name');

      // Show first 20 series as reference
      console.log('\nFirst 20 series on Emby 2:');
      series.slice(0, 20).forEach(s => {
        console.log(`   - ${s.Name}`);
      });
    }

    // Try to find by exact ID if we know it exists
    console.log('\n🔍 Searching for series that might be Bondi Rescue...');

    // Check if there's a series with Season 1 that could be Bondi Rescue
    for (const s of series.slice(0, 50)) { // Check first 50 series
      const seasonsUrl = `${EMBY2_URL}/Items?ParentId=${s.Id}&IncludeItemTypes=Season&Fields=IndexNumber&api_key=${EMBY2_API_KEY}`;
      try {
        const seasonsRes = await axios.get(seasonsUrl);
        if (seasonsRes.data.Items && seasonsRes.data.Items.length > 0) {
          const hasSeason1 = seasonsRes.data.Items.some(season => season.IndexNumber === 1);
          if (hasSeason1 && s.Name.toLowerCase().includes('bon')) {
            console.log(`   Possible match: "${s.Name}" has Season 1`);
          }
        }
      } catch (e) {
        // Ignore errors for individual series
      }
    }

  } catch (error) {
    console.error('Error:', error.message);
  }
}

listEmby2Series().catch(console.error);