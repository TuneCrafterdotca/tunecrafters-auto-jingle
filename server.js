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

const sleep = (ms)=> new Promise(r=>setTimeout(r,ms));
function tmpPath(name){ return path.join(__dirname, `tmp_${Date.now()}_${name}`); }

const PROVIDERS = {
  stableAudio: 'https://api.stability.ai/v2beta/audio/generate',
  elevenLabs: (voiceId)=>`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/stream`,
  cometUdio: 'https://api.cometapi.com/v1/udio/generate'
};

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

async function generateMusicBed({ prompt, durationSec=30 }){
  const url = PROVIDERS.stableAudio;
  const headers = { 'Authorization': `Bearer ${process.env.STABILITY_API_KEY}`, 'Accept': 'audio/wav', 'Content-Type': 'application/json' };
  const body = { prompt, duration: durationSec, format: 'wav' };
  const { data } = await axios.post(url, body, { headers, responseType: 'arraybuffer' });
  const file = tmpPath('bed.wav');
  fs.writeFileSync(file, Buffer.from(data));
  return file;
}

async function ttsVoiceover({ text, speed=1.18, voiceId }){
  const url = PROVIDERS.elevenLabs(voiceId || process.env.ELEVENLABS_VOICE_ID);
  const headers = { 'xi-api-key': process.env.ELEVENLABS_API_KEY, 'Accept': 'audio/mpeg', 'Content-Type': 'application/json' };
  const body = { text, model_id: 'eleven_multilingual_v2', voice_settings: { stability: 0.4, similarity_boost: 0.7, style: 0.4 } };
  const { data } = await axios.post(url+`?optimize_streaming_latency=0&output_format=mp3_44100_128`, body, { headers, responseType: 'arraybuffer' });
  const file = tmpPath('vo.mp3');
  fs.writeFileSync(file, Buffer.from(data));
  return file;
}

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

// Stripe: create Checkout Session for plans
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

// Verify session before enabling generator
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

// Main generation route
app.post('/api/generate', async (req, res)=>{
  try{
    const { businessName, promoPoints, genre='pop rock', tempoBpm=120, durationSec=30, mode='vo+bed' } = req.body||{};
    const sessionId = req.query.sessionId || req.headers['x-session-id'];

    if(stripe){
      if(!sessionId) return res.status(403).send('Missing sessionId');
      const s = await stripe.checkout.sessions.retrieve(sessionId);
      const ok = s && (s.payment_status === 'paid' || s.status === 'complete');
      if(!ok) return res.status(403).send('Payment not verified');
    }

    if(!businessName) return res.status(400).send('businessName required');

    const lyrics = await writeLyricsOrScript({ businessName, promoPoints, genre, mode });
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

const PORT = process.env.PORT || 3000;
app.listen(PORT, ()=> console.log(`▶︎ http://localhost:${PORT}`));