// Preloaded into the real server by server.pg.test.js: replaces the outside APIs, nothing else.
globalThis.fetch = async (url) => {
  const reply = (body) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  if (String(url).startsWith('https://api.anthropic.com/')) {
    console.log('FAKE_CLAUDE_CALLED');
    await new Promise((r) => { setTimeout(r, 1500); });
    return reply({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Bonjour !' }] });
  }
  if (String(url).startsWith('https://graph.facebook.com/')) return reply({ messages: [{ id: `wamid.OUT${Date.now()}` }] });
  throw new Error(`unexpected fetch ${url}`);
};
