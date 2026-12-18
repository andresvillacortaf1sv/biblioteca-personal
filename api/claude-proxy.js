export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  try {
    const body = req.body;
    const apiKey = process.env.GROQ_API_KEY;

    const userMessage = body.messages.find(m => m.role === 'user');
    const prompt = typeof userMessage.content === 'string'
      ? userMessage.content
      : userMessage.content.map(c => c.text || '').join('');

    // Groq dio de baja llama-3.3-70b-versatile (16/08/2026). Usamos los gpt-oss.
    // gpt-oss-20b tiene límites de tasa más altos en el tier gratis, así que va
    // primero; si está saturado (429) o falla el modelo (404), caemos a 120b.
    const MODELS = ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'];
    // gpt-oss usa max_completion_tokens; damos margen porque los tokens de
    // razonamiento cuentan y no queremos que el JSON salga truncado.
    const maxTokens = Math.max(body.max_tokens || 1200, 2048);

    let last = null;
    for (let i = 0; i < MODELS.length; i++) {
      const model = MODELS[i];
      const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          max_completion_tokens: maxTokens,
          reasoning_effort: 'low',
          temperature: 0.7,
          messages: [{ role: 'user', content: prompt }],
        }),
      });

      if (groqRes.ok) {
        const data = await groqRes.json();
        const text = data.choices?.[0]?.message?.content || '';
        return res.status(200).json({ content: [{ type: 'text', text }], model });
      }

      const errData = await groqRes.json().catch(() => ({}));
      last = { status: groqRes.status, error: errData };
      // Solo tiene sentido reintentar con otro modelo ante rate-limit o modelo inexistente.
      if (groqRes.status !== 429 && groqRes.status !== 404) break;
      // Breve espera antes de probar el siguiente modelo.
      if (i < MODELS.length - 1) await new Promise(r => setTimeout(r, 500));
    }

    return res.status(last?.status || 502).json({ error: last?.error || 'upstream error' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
