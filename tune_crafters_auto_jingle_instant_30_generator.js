//// README (quick start)
// 1) Create a folder and add these files with the same structure.
// 2) Run:  npm install
// 3) Copy .env.example to .env and set your real API keys.
// 4) Start locally:  npm run dev   (then open http://localhost:3000)
// 5) Deploy to Render / Railway / Fly.io / any Node host. Ensure ffmpeg is available or use the cloud buildpack noted below.
//
// NOTES
// • Provider defaults: Stable Audio (instrumental bed with exact duration) + ElevenLabs (fast dealer-style VO).
// • Switch to “sung” mode to try Udio via CometAPI (third‑party aggregator). See /api/providers in server.js.
// • Stable Audio supports specifying duration seconds directly (perfect for :30s). ElevenLabs supports speed control.
//
// -----------------------------
// package.json
// -----------------------------
{
  "name": "tunecrafters-auto-jingle",
  "version": "1.1.0",
  "type": "module",
  "scripts": {
    "dev": "node server.js",
    "start": "NODE_ENV=production node server.js"
  },
  "dependencies": {
    "axios": "^1.7.2",
    "dotenv": "^16.4.5",
    "express": "^4.19.2",
    "fluent-ffmpeg": "^2.1.2",
    "form-data": "^4.0.0",
    "multer": "^1.4.5-lts.1",
    "openai": "^4.57.0",
    "stripe": "^16.6.0"
  }
}

// -----------------------------
// .env.example
// -----------------------------
// Copy to .env and fill
OPENAI_API_KEY=sk-...
STABILITY_API_KEY=...
ELEVENLABS_API_KEY=...
ELEVENLABS_VOICE_ID=21m00Tcm4TlvDq8ikWAM  # sample voice id (change if you have a preferred one)

# Optional: Udio via CometAPI (third‑party)
COMET_API_KEY=...

# Stripe (for gated generation)
STRIPE_SECRET_KEY=sk_live_...
STRIPE_PRICE_BASIC=price_...
STRIPE_PRICE_BUSINESS_BASIC=price_...
STRIPE_PRICE_PRO_YEARLY=price_...

# App (used for success_url)
APP_BASE_URL=https://your-app.onrender.com
PORT=3000

// -----------------------------
// public/index.html
// -----------------------------
// public/index.html
// -----------------------------
<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>TuneCrafters – Instant Jingle</title>
  <style>
    body{font-family:system-ui,Segoe UI,Roboto,Arial,sans-serif;margin:0;background:#0b1220;color:#eaf0ff}
    .wrap{max-width:900px;margin:32px auto;padding:20px}
    h1{font-size:28px;margin:0 0 12px}
    form{display:grid;gap:12px;background:#111a2a;border:1px solid #1e2b44;border-radius:16px;padding:16px}
    input,select,textarea{padding:10px;border-radius:10px;border:1px solid #2b3b5d;background:#0f1726;color:#eaf0ff}
    button{background:#3b82f6;color:#fff;border:0;padding:12px 16px;border-radius:12px;font-weight:700;cursor:pointer}
    .row{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(200px,1fr))}
    .card{background:#0f1726;border:1px solid #1b2946;border-radius:16px;padding:16px;margin-top:16px}
    .muted{color:#aab7d1;font-size:12px}
    audio{width:100%;margin-top:10px}
    .meter{height:8px;background:#1b2946;border-radius:999px;overflow:hidden}
    .meter > div{height:100%;background:#3b82f6;width:0%}
    .error{background:#3b1f1f;color:#ffdfe0;border:1px solid #6a2b2b;padding:10px;border-radius:10px;margin-top:10px}
  </style>
</head>
<body>
  <div class="wrap">
    <h1>Generate a :30 Jingle Automatically</h1>
    <p class="muted">Enter your details and get an instant 30‑second track. Uses Stable Audio for the music bed and ElevenLabs for the voiceover. Switch to “Sung” to try a full song via Udio (beta).</p>

    <form id="jingleForm">
      <div class="row">
        <input name="businessName" placeholder="Business name (e.g., Gan Chev)" required />
        <input name="customerName" placeholder="Customer name (optional)" />
      </div>
      <div class="row">
        <input name="genre" value="pop rock" placeholder="Genre (e.g., pop rock, country)" />
        <input name="tempoBpm" type="number" value="120" placeholder="Tempo BPM" />
        <input name="durationSec" type="number" value="30" placeholder=":seconds" />
      </div>
      <textarea name="promoPoints" rows="4" placeholder="Key points (e.g., 0% financing, employee pricing, Costco bonus, call xxx‑xxx‑xxxx)"></textarea>
      <select name="mode">
        <option value="vo+bed" selected>Voiceover + Instrumental (exact :30)</option>
        <option value="sung">Sung Jingle (beta via Udio)</option>
      </select>
      <button type="submit">Generate</button>
    </form>

    <div id="progress" class="card" style="display:none">
      <div class="meter"><div id="bar"></div></div>
      <p id="status" class="muted">Starting…</p>
    </div>

    <div id="result" class="card" style="display:none">
      <h3>Your Jingle</h3>
      <audio id="player" controls></audio>
      <div style="margin-top:8px">
        <a id="downloadLink" download>Download WAV</a>
      </div>
      <pre id="lyrics" class="muted"></pre>
    </div>

    <div id="err" class="error" style="display:none"></div>
  </div>

  <script>
    const form = document.getElementById('jingleForm');
    const progress = document.getElementById('progress');
    const bar = document.getElementById('bar');
    const status = document.getElementById('status');
    const result = document.getElementById('result');
    const player = document.getElementById('player');
    const download = document.getElementById('downloadLink');
    const lyricsEl = document.getElementById('lyrics');
    const err = document.getElementById('err');

    function setProgress(p, msg){
      progress.style.display = 'block';
      bar.style.width = (p|0) + '%';
      status.textContent = msg;
    }

    form.addEventListener('submit', async (e)=>{
      e.preventDefault();
      err.style.display = 'none';
      result.style.display = 'none';
      setProgress(5, 'Preparing…');
      const data = Object.fromEntries(new FormData(form).entries());
      try{
        setProgress(15, 'Writing lyrics / script…');
        const res = await fetch('/api/generate', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(data)});
        if(!res.ok) throw new Error('Generation failed');
        setProgress(70, 'Mixing audio…');
        const blob = await res.blob();
        setProgress(95, 'Finalizing…');
        const url = URL.createObjectURL(blob);
        player.src = url;
        download.href = url;
        // fetch lyrics header if present
        const lyrHdr = res.headers.get('X-Lyrics');
        lyricsEl.textContent = lyrHdr ? decodeURIComponent(lyrHdr) : '';
        result.style.display = 'block';
        setProgress(100, 'Done');
      }catch(ex){
        err.textContent = ex.message || 'Something went wrong.';
        err.style.display = 'block';
      }
    });
  </script>
</body>
</html>

// -----------------------------
// server.js (Node/Express backend)
// -----------------------------
import 'dotenv/config';
import express from 'express';
import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import ffmpeg from 'fluent-ffmpeg';
import { OpenAI } from 'openai';
import Stripe from 'stripe';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
app.use(express.json({limit:'1mb'}));
app.use(express.static(path.join(__dirname, 'public')));

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;

// --- helper: tiny wait
const sleep = (ms)=> new Promise(r=>setTimeout(r,ms));

// --- helper: write temp file
function tmpPath(name){
  return path.join(__dirname, `tmp_${Date.now()}_${name}`);
}

// --- Provider endpoints
const PROVIDERS = {
  stableAudio: 'https://api.stability.ai/v2beta/audio/generate', // duration supported
  elevenLabs: (voiceId)=>`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/stream`,
  cometUdio: 'https://api.cometapi.com/v1/udio/generate' // third‑party aggregator (optional)
};

// --- 1) Lyrics / script via OpenAI
async function writeLyricsOrScript({ businessName, promoPoints, genre, mode }){
  const prompt = `Write tight, catchy ${mode==='sung'?'song lyrics':'radio ad copy'} for a 30 second ${genre} jingle for ${businessName}.
Include these points naturally: ${promoPoints||'none provided'}.
Keep it 6–8 short lines, vivid, brand-safe, Canadian spelling. Return only the text.`;
  const resp = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [{role:'user', content: prompt}],
    temperature: 0.7,
    max_tokens: 220
  });
  return resp.choices[0].message.content.trim();
}

// --- 2) Music bed via Stable Audio (exact seconds)
async function generateMusicBed({ prompt, durationSec=30 }){
  const url = PROVIDERS.stableAudio;
  const headers = { 'Authorization': `Bearer ${process.env.STABILITY_API_KEY}`, 'Accept': 'audio/wav', 'Content-Type': 'application/json' };
  const body = { prompt, duration: durationSec, format: 'wav' };
  const { data } = await axios.post(url, body, { headers, responseType: 'arraybuffer' });
  const file = tmpPath('bed.wav');
  fs.writeFileSync(file, Buffer.from(data));
  return file;
}

// --- 3) Voiceover via ElevenLabs (speed controllable)
async function ttsVoiceover({ text, speed=1.18, voiceId }){
  const url = PROVIDERS.elevenLabs(voiceId || process.env.ELEVENLABS_VOICE_ID);
  const headers = { 'xi-api-key': process.env.ELEVENLABS_API_KEY, 'Accept': 'audio/mpeg', 'Content-Type': 'application/json' };
  const body = { text, model_id: 'eleven_multilingual_v2', voice_settings: { stability: 0.4, similarity_boost: 0.7, style: 0.4 } };
  const { data } = await axios.post(url+`?optimize_streaming_latency=0&output_format=mp3_44100_128`, body, { headers, responseType: 'arraybuffer' });
  const file = tmpPath('vo.mp3');
  fs.writeFileSync(file, Buffer.from(data));
  return file;
}

// --- 4) Optional: sung jingle via Udio (CometAPI aggregator)
async function udioSong({ prompt, durationSec=30 }){
  const { COMET_API_KEY } = process.env;
  if(!COMET_API_KEY) throw new Error('COMET_API_KEY missing');
  const headers = { 'Authorization': `Bearer ${COMET_API_KEY}`, 'Content-Type': 'application/json' };
  const body = { prompt, duration: durationSec, style: 'advert jingle, catchy hook, pop rock' };
  const { data } = await axios.post(PROVIDERS.cometUdio, body, { headers });
  const audioUrl = data?.audio_url;
  if(!audioUrl) throw new Error('Udio provider did not return audio_url');
  const wav = await axios.get(audioUrl, { responseType: 'arraybuffer' });
  const file = tmpPath('song.wav');
  fs.writeFileSync(file, Buffer.from(wav.data));
  return file;
}

// --- 5) Mix (duck the bed under voice)
async function mix({ bedPath, voPath, targetSec=30 }){
  return new Promise((resolve, reject)=>{
    const out = tmpPath('final.wav');
    ffmpeg()
      .input(bedPath)
      .input(voPath)
      .audioFilters([
        '[0:a]volume=0.7, dynaudnorm=f=75:g=5 [bed]',
        '[1:a]adelay=80|80, volume=1.2 [vo]',
        '[bed][vo]sidechaincompress=threshold=0.05:ratio=12:attack=5:release=1000:makeup=6 [mix]'
      ])
      .outputOptions(['-map [mix]', '-ac 2', '-ar 44100'])
      .duration(targetSec + 0.2)
      .on('end', ()=> resolve(out))
      .on('error', reject)
      .save(out);
  });
}

// --- Stripe: create Checkout Session for plans
app.post('/api/create-checkout-session', async (req, res)=>{
  try{
    if(!stripe) return res.status(400).send('Stripe not configured');
    const { plan } = req.body || {};
    const priceMap = {
      basic: process.env.STRIPE_PRICE_BASIC,
      business_basic: process.env.STRIPE_PRICE_BUSINESS_BASIC,
      pro_yearly: process.env.STRIPE_PRICE_PRO_YEARLY
    };
    const price = priceMap[plan];
    if(!price) return res.status(400).send('Unknown plan');

    const session = await stripe.checkout.sessions.create({
      mode: plan === 'pro_yearly' ? 'subscription' : 'payment',
      line_items: [{ price, quantity: 1 }],
      allow_promotion_codes: true,
      automatic_tax: { enabled: true },
      success_url: `${process.env.APP_BASE_URL}/embed.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${process.env.APP_BASE_URL}/cancel.html`
    });
    res.json({ url: session.url });
  }catch(e){
    console.error(e);
    res.status(500).send('Could not create session');
  }
});

// --- Stripe: verify session before enabling generator
app.get('/api/verify-session', async (req,res)=>{
  try{
    if(!stripe) return res.status(200).json({ ok:true, note:'dev mode (no Stripe)'});
    const { session_id } = req.query;
    const s = await stripe.checkout.sessions.retrieve(session_id);
    const ok = s && (s.payment_status === 'paid' || s.status === 'complete');
    if(!ok) return res.status(403).json({ ok:false });
    res.json({ ok:true, email: s.customer_details?.email || null });
  }catch(e){
    res.status(400).json({ ok:false, err: e.message });
  }
});

// --- Main generation route (requires session verification if Stripe is set)
app.post('/api/generate', async (req, res)=>{
  try{
    const { businessName, promoPoints, genre='pop rock', tempoBpm=120, durationSec=30, mode='vo+bed' } = req.body||{};
    const sessionId = req.query.sessionId || req.headers['x-session-id'];

    // Gate by Stripe session when configured
    if(stripe){
      if(!sessionId) return res.status(403).send('Missing sessionId');
      const s = await stripe.checkout.sessions.retrieve(sessionId);
      const ok = s && (s.payment_status === 'paid' || s.status === 'complete');
      if(!ok) return res.status(403).send('Payment not verified');
    }

    if(!businessName) return res.status(400).send('businessName required');

    // 1) Lyrics / script
    const lyrics = await writeLyricsOrScript({ businessName, promoPoints, genre, mode });

    // 2) Build a music prompt
    const musicPrompt = `${genre} instrumental, upbeat, catchy advertising jingle bed, bright guitars, modern drums, 44100Hz, no vocals, key of C, ${tempoBpm} BPM for ${businessName}.`;

    let finalPath;
    if(mode === 'sung'){
      const songPath = await udioSong({ prompt: `${genre} catchy song for ${businessName}. Include: ${promoPoints}.`, durationSec: Number(durationSec)||30 });
      finalPath = songPath;
    } else {
      const bed = await generateMusicBed({ prompt: musicPrompt, durationSec: Number(durationSec)||30 });
      const vo = await ttsVoiceover({ text: lyrics });
      finalPath = await mix({ bedPath: bed, voPath: vo, targetSec: Number(durationSec)||30 });
    }

    const wav = fs.readFileSync(finalPath);
    res.setHeader('Content-Type','audio/wav');
    res.setHeader('Content-Disposition','attachment; filename="jingle.wav"');
    res.setHeader('X-Lyrics', encodeURIComponent(lyrics));
    res.send(wav);

  }catch(err){
    console.error(err);
    res.status(500).send(err?.message || 'Generation error');
  }
});

// Serve
const PORT = process.env.PORT || 3000;
app.listen(PORT, ()=> console.log(`▶︎ http://localhost:${PORT}`));

// -----------------------------
// DEPLOYMENT TIPS
// -----------------------------
// • Render.com / Railway.app: add environment variables, enable a Node build. For ffmpeg, add an ffmpeg buildpack (or use a prebuilt image with ffmpeg).
// • Vercel: use a separate mixing microservice (Docker) because ffmpeg/mixing is long‑running.
// • Storage: you can stream the WAV back (as above) or push to S3/R2 and return a signed URL.
// • Stripe: gate /api/generate behind a “paid” flag by listening to checkout.session.completed webhook and issuing a signed token your front‑end sends with the form.
// -----------------------------
// public/embed.html (for post-checkout; verifies session_id and then shows generator)
// -----------------------------
<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>TuneCrafter – Generate Your Jingle</title>
  <style>
    body{font-family:system-ui,Segoe UI,Roboto,Arial,sans-serif;margin:0;background:#0b1220;color:#eaf0ff}
    .wrap{max-width:900px;margin:32px auto;padding:20px}
    .card{background:#0f1726;border:1px solid #1b2946;border-radius:16px;padding:16px;margin-top:16px}
    input,textarea,select{padding:10px;border-radius:10px;border:1px solid #2b3b5d;background:#0f1726;color:#eaf0ff;width:100%}
    button{background:#3b82f6;color:#fff;border:0;padding:12px 16px;border-radius:12px;font-weight:700;cursor:pointer}
    audio{width:100%;margin-top:10px}
    .muted{color:#aab7d1;font-size:12px}
  </style>
</head>
<body>
  <div class="wrap">
    <h1>Generate Your Jingle</h1>
    <div id="gate" class="card">Verifying your purchase…</div>
    <div id="gen" class="card" style="display:none">
      <form id="f">
        <div style="display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(200px,1fr))">
          <input name="businessName" placeholder="Business name" required />
          <input name="genre" value="pop rock" />
          <input name="tempoBpm" type="number" value="120" />
          <input name="durationSec" type="number" value="30" />
        </div>
        <textarea name="promoPoints" rows="4" placeholder="Key points"></textarea>
        <select name="mode"><option value="vo+bed">Voiceover + Instrumental</option><option value="sung">Sung (beta)</option></select>
        <button>Generate</button>
      </form>
      <div id="out" style="display:none">
        <audio id="player" controls></audio>
        <div><a id="dl" download>Download WAV</a></div>
        <pre id="lyrics" class="muted"></pre>
      </div>
    </div>
  </div>
  <script>
    const qs = new URLSearchParams(location.search);
    const sessionId = qs.get('session_id');
    const gate = document.getElementById('gate');
    const gen = document.getElementById('gen');

    async function verify(){
      const r = await fetch(`/api/verify-session?session_id=${encodeURIComponent(sessionId)}`);
      if(r.ok){ gate.style.display='none'; gen.style.display='block'; }
      else { gate.textContent = 'Payment not verified. Please contact support.'; }
    }

    if(sessionId) verify(); else gate.textContent = 'Missing session id.';

    const f = document.getElementById('f');
    const out = document.getElementById('out');
    f.addEventListener('submit', async (e)=>{
      e.preventDefault();
      const data = Object.fromEntries(new FormData(f).entries());
      const r = await fetch(`/api/generate?sessionId=${encodeURIComponent(sessionId)}`, {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(data)});
      if(!r.ok){ alert('Generation failed'); return; }
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      document.getElementById('player').src = url;
      document.getElementById('dl').href = url;
      const lyr = r.headers.get('X-Lyrics');
      document.getElementById('lyrics').textContent = lyr ? decodeURIComponent(lyr) : '';
      out.style.display='block';
    });
  </script>
</body>
</html>

// -----------------------------
// public/cancel.html
// -----------------------------
<!doctype html>
<html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><title>Payment Cancelled</title></head>
<body style="font-family:system-ui,Segoe UI,Roboto,Arial,sans-serif;background:#0b1220;color:#eaf0ff">
  <div style="max-width:720px;margin:48px auto;padding:24px;background:#0f1726;border:1px solid #1b2946;border-radius:16px;">
    <h1>Payment cancelled</h1>
    <p>You can safely close this page and try again anytime.</p>
  </div>
</body></html>

