(async () => {
  try {
    const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000';
    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'ceo@openweb.co.za', password: 'Maniac20!' })
    });

    if (!loginRes.ok) {
      throw new Error(`Login failed with status ${loginRes.status}`);
    }

    const { token } = await loginRes.json();

    const statusRes = await fetch(`${BASE_URL}/api/content/series/5993/storage-status`, {
      headers: { Authorization: `Bearer ${token}` }
    });

    if (!statusRes.ok) {
      throw new Error(`Storage status request failed with status ${statusRes.status}`);
    }

    const data = await statusRes.json();
    const season6 = data.seasons.find((s) => s.seasonNumber === 6);

    if (!season6) {
      throw new Error('Season 6 not found in storage status response');
    }

    console.log('Season 6 summary:', {
      present: season6.presentCount,
      missing: season6.missingCount,
      availableOnEmby2: season6.emby2OnlyCount,
      missingLocalOnly: season6.missingLocalOnlyCount
    });

    if (typeof season6.presentCount !== 'number' || typeof season6.missingCount !== 'number') {
      throw new Error('Season 6 response missing count metrics');
    }

    console.log('✅ Storage status API returned structured counts for Season 6');
  } catch (error) {
    console.error('❌ Storage status check failed:', error.message);
    process.exitCode = 1;
  }
})();
