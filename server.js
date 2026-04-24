const http = require('http');
const https = require('https');

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, x-jn-key, x-claude-key, x-jn-user',
    'Content-Type': 'application/json'
  };
}

function fetchJSON(url, options) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https') ? https : http;
    const req = lib.request(url, options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
        catch(e) { resolve({ status: res.statusCode, body: data }); }
      });
    });
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

function fetchBuffer(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ buffer: Buffer.concat(chunks), type: res.headers['content-type'] || 'image/png' }));
    }).on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const headers = corsHeaders();

  if (req.method === 'OPTIONS') {
    res.writeHead(200, headers); res.end(); return;
  }

  const jnKey = req.headers['x-jn-key'] || '';
  const claudeKey = req.headers['x-claude-key'] || '';
  const jnUser = req.headers['x-jn-user'] || 'estimator';

  let body = '';
  req.on('data', chunk => body += chunk);
  await new Promise(resolve => req.on('end', resolve));

  try {
    // Health check
    if (req.url === '/' || req.url === '') {
      res.writeHead(200, headers);
      res.end(JSON.stringify({ status: 'Roof AI server running' }));
      return;
    }

    // GET tasks assigned to user
    if (req.url === '/api/tasks' && req.method === 'GET') {
      const r = await fetchJSON('https://app.jobnimbus.com/api1/tasks?limit=50&sort=-date_created', {
        method: 'GET',
        headers: { 'Authorization': 'Bearer ' + jnKey }
      });
      
      // Filter tasks assigned to the user
      let tasks = r.body.results || [];
      const userLower = jnUser.toLowerCase();
      
      tasks = tasks.filter(task => {
        // Check assigned_to name
        const assignedTo = (task.assigned_to_name || task.assigned_to || '').toLowerCase();
        const members = JSON.stringify(task.members || []).toLowerCase();
        const workers = JSON.stringify(task.workers || []).toLowerCase();
        const tags = JSON.stringify(task.tags || []).toLowerCase();
        
        return assignedTo.includes(userLower) || 
               members.includes(userLower) || 
               workers.includes(userLower) ||
               tags.includes(userLower);
      });

      res.writeHead(200, headers);
      res.end(JSON.stringify({ results: tasks, count: tasks.length }));
      return;
    }

    // GET jobs from JobNimbus
    if (req.url === '/api/jobs' && req.method === 'GET') {
      const r = await fetchJSON('https://app.jobnimbus.com/api1/jobs?limit=25&sort=-date_created', {
        method: 'GET',
        headers: { 'Authorization': 'Bearer ' + jnKey }
      });
      res.writeHead(r.status, headers);
      res.end(JSON.stringify(r.body));
      return;
    }

    // GET contacts from JobNimbus
    if (req.url === '/api/contacts' && req.method === 'GET') {
      const r = await fetchJSON('https://app.jobnimbus.com/api1/contacts?limit=25&sort=-date_created', {
        method: 'GET',
        headers: { 'Authorization': 'Bearer ' + jnKey }
      });
      res.writeHead(r.status, headers);
      res.end(JSON.stringify(r.body));
      return;
    }

    // POST estimate to JobNimbus
    if (req.url === '/api/estimates' && req.method === 'POST') {
      const r = await fetchJSON('https://app.jobnimbus.com/api1/estimates', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + jnKey, 'Content-Type': 'application/json' },
        body: body
      });
      res.writeHead(r.status, headers);
      res.end(JSON.stringify(r.body));
      return;
    }

    // AI measure via Claude vision
    if (req.url === '/api/measure' && req.method === 'POST') {
      const { imageUrl } = JSON.parse(body);
      const { buffer, type } = await fetchBuffer(imageUrl);
      const base64Data = buffer.toString('base64');
      const r = await fetchJSON('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': claudeKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 500,
          messages: [{ role: 'user', content: [
            { type: 'image', source: { type: 'base64', media_type: type, data: base64Data }},
            { type: 'text', text: 'Satellite image of a property. Estimate total roof footprint in sqft. Include all sections. Reply ONLY in JSON: {"estimated_sqft": 2000, "confidence": "high", "notes": "brief"}' }
          ]}]
        })
      });
      const text = r.body?.content?.[0]?.text || '{}';
      const clean = text.replace(/```json|```/g,'').trim();
      res.writeHead(200, headers);
      res.end(clean);
      return;
    }

    res.writeHead(404, headers);
    res.end(JSON.stringify({ error: 'Not found' }));

  } catch(e) {
    res.writeHead(500, headers);
    res.end(JSON.stringify({ error: e.message }));
  }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Roof AI server on port ' + PORT));
