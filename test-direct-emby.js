const axios = require('axios');

async function testDirectEmby() {
  try {
    console.log('Testing direct Emby API...\n');
    
    const emby1Url = 'https://29265.brr.savethecdn.com';
    const apiKey = '79af4676cf7e4f2085154924287b73b7';
    
    console.log('Searching for "Bondi Vet" directly on Emby 1...');
    const response = await axios.get(`${emby1Url}/Items`, {
      params: {
        api_key: apiKey,
        SearchTerm: 'Bondi Vet',
        Recursive: true,
        IncludeItemTypes: 'Movie,Series,Season,Episode',
        Fields: 'BasicSyncInfo,Overview,Year,PremiereDate,SeriesName,SeasonName,IndexNumber,ParentIndexNumber',
        Limit: 10
      }
    });
    
    console.log('Response type:', typeof response.data);
    console.log('Response keys:', Object.keys(response.data));
    console.log('Items found:', response.data.Items ? response.data.Items.length : 0);
    
    if (response.data.Items && response.data.Items.length > 0) {
      console.log('\nFirst few results:');
      response.data.Items.slice(0, 5).forEach(item => {
        console.log(`  - ${item.Name} (${item.Type})`);
      });
      
      // Look for the series
      const series = response.data.Items.find(item => 
        item.Type === 'Series' && item.Name.includes('Bondi')
      );
      
      if (series) {
        console.log(`\n✅ Found series: ${series.Name} (ID: ${series.Id})`);
      }
    }
    
  } catch (error) {
    console.error('Error:', error.message);
    if (error.response) {
      console.error('Response status:', error.response.status);
      console.error('Response data:', error.response.data);
    }
  }
}

testDirectEmby();