const fetch = require('node-fetch');

async function getToken() {
  try {
    const response = await fetch('https://emby.openweb.live/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'ceo@openweb.co.za',
        password: 'Maniac20!'
      })
    });

    if (response.ok) {
      const data = await response.json();
      console.log('Token:', data.token);
      return data.token;
    } else {
      console.log('Login failed:', response.status);
    }
  } catch (error) {
    console.log('Error:', error.message);
  }
}

getToken();