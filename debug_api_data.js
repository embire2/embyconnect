const fetch = require('node-fetch');

async function debugAPIs() {
  const token = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VySWQiOiJ1c2VyXzE3NTY2NjE5NzA4OTRfeDF4Mmc4N3FrIiwidXNlcm5hbWUiOiJjZW9Ab3BlbndlYi5jby56YSIsImlhdCI6MTc1Nzg2Nzk3NSwiZXhwIjoxNzU3OTU0Mzc1fQ.pYfs7JIiO5ADAFyXmleOyp745eR5woCpKu-IGkC5Suw';

  console.log('🔍 === DEBUGGING API DATA ===\n');

  // Test 1: Latest Movies
  console.log('1️⃣ Testing /api/movies/latest...');
  try {
    const moviesRes = await fetch('https://emby.openweb.live/api/movies/latest', {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    const movies = await moviesRes.json();
    console.log('   Raw response type:', typeof movies);
    console.log('   Raw response:', JSON.stringify(movies).substring(0, 200));

    const movieArray = Array.isArray(movies) ? movies : (movies.movies || movies.data || []);
    console.log(`   Total movies: ${movieArray.length}`);
    if (movieArray.length > 0) {
      const sample = movieArray[0];
      console.log('   Sample movie structure:');
      console.log('   - Name:', sample.Name || sample.name);
      console.log('   - Year:', sample.ProductionYear);
      console.log('   - Runtime:', sample.RunTimeTicks);
      console.log('   - Rating:', sample.CommunityRating);
      console.log('   - Genres:', sample.Genres);
      console.log('   - Overview:', sample.Overview ? sample.Overview.substring(0, 50) + '...' : 'None');
      console.log('   - All keys:', Object.keys(sample).slice(0, 10).join(', '), '...');
    }
  } catch (error) {
    console.log('   ❌ Error:', error.message);
  }

  // Test 2: Search for Mountain Men
  console.log('\n2️⃣ Testing /api/emby/search for "Mountain Men"...');
  try {
    const searchRes = await fetch('https://emby.openweb.live/api/emby/search?query=Mountain%20Men', {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    const results = await searchRes.json();
    console.log('   Raw search response type:', typeof results);

    const resultsArray = Array.isArray(results) ? results : [];
    console.log(`   Total results: ${resultsArray.length}`);
    const mountainMen = resultsArray.find(r => r.Name === 'Mountain Men');
    if (mountainMen) {
      console.log('   Mountain Men found:');
      console.log('   - ID:', mountainMen.Id);
      console.log('   - Type:', mountainMen.Type);
      console.log('   - Year:', mountainMen.ProductionYear);
      console.log('   - Overview:', mountainMen.Overview ? mountainMen.Overview.substring(0, 50) + '...' : 'None');
    }
  } catch (error) {
    console.log('   ❌ Error:', error.message);
  }

  // Test 3: Get Seasons for Mountain Men
  console.log('\n3️⃣ Testing /api/emby/series/{id}/seasons...');
  try {
    // First find Mountain Men
    const searchRes = await fetch('https://emby.openweb.live/api/emby/search?query=Mountain%20Men', {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    const results = await searchRes.json();
    const resultsArray2 = Array.isArray(results) ? results : [];
    const mountainMen = resultsArray2.find(r => r.Name === 'Mountain Men' && r.Type === 'Series');

    if (mountainMen) {
      console.log(`   Getting seasons for Mountain Men (${mountainMen.Id})...`);

      const seasonsRes = await fetch(`https://emby.openweb.live/api/emby/series/${mountainMen.Id}/seasons`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (seasonsRes.ok) {
        const seasons = await seasonsRes.json();
        console.log(`   Total seasons: ${seasons.length}`);

        if (seasons.length > 0) {
          const sample = seasons[0];
          console.log('   Sample season:');
          console.log('   - Name:', sample.Name);
          console.log('   - IndexNumber:', sample.IndexNumber);
          console.log('   - ChildCount:', sample.ChildCount);
          console.log('   - RecursiveItemCount:', sample.RecursiveItemCount);
          console.log('   - All keys:', Object.keys(sample).join(', '));
        }
      } else {
        console.log(`   ❌ Seasons API error: ${seasonsRes.status}`);
      }
    }
  } catch (error) {
    console.log('   ❌ Error:', error.message);
  }

  // Test 4: Check Emby 2 status
  console.log('\n4️⃣ Testing /api/emby2/check-items...');
  try {
    const checkRes = await fetch('https://emby.openweb.live/api/emby2/check-items', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ itemIds: ['3931'] }) // Mountain Men ID
    });

    if (checkRes.ok) {
      const status = await checkRes.json();
      console.log('   Response:', JSON.stringify(status));
    } else {
      console.log(`   ❌ Check API error: ${checkRes.status}`);
    }
  } catch (error) {
    console.log('   ❌ Error:', error.message);
  }
}

debugAPIs();