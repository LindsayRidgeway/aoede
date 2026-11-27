// functions/aoedeApi.js — CORS-enabled version

const getSimplificationPrompt6 = require('./simplifiers/simplify6.js').default;
const getSimplificationPrompt9 = require('./simplifiers/simplify9.js').default;
const getSimplificationPrompt12 = require('./simplifiers/simplify12.js').default;
const getSimplificationPrompt15 = require('./simplifiers/simplify15.js').default;
const getSimplificationPrompt18 = require('./simplifiers/simplify18.js').default;

const fetch = require('node-fetch');
const { connectLambda } = require('@netlify/blobs');
const { searchGutenbergBooks } = require('../lib/gutenbergCatalog');
const { GUTENBERG_HOSTS, getGutenbergFileUrl } = require('../../gutenbergUrls');
const OPENAI_MODEL = 'gpt-4o';

const bookResponse = (statusCode, data) => ({
  statusCode,
  headers: {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json; charset=utf-8',
  },
  body: JSON.stringify(data),
});

const getCharsetFromText = (text) => {
  if (!text) return null;

  const match =
    text.match(/<meta[^>]+charset=["']?\s*([a-zA-Z0-9._-]+)/i) ||
    text.match(/<meta[^>]+content=["'][^"']*charset=([a-zA-Z0-9._-]+)/i);

  return match ? match[1] : null;
};

const normalizeCharset = (charset) => {
  if (!charset) return 'utf-8';

  const normalized = charset.toLowerCase().trim();

  if (normalized === 'iso-8859-1' || normalized === 'latin1') {
    return 'windows-1252';
  }

  return normalized;
};

const decodeResponseText = async (response) => {
  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  const headerCharset = response.headers.get('content-type')?.match(/charset=([^;]+)/i)?.[1] || null;
  const previewText = new TextDecoder('ascii').decode(bytes.slice(0, 4096));
  const metaCharset = getCharsetFromText(previewText);
  const charset = normalizeCharset(metaCharset || headerCharset);

  try {
    return new TextDecoder(charset).decode(bytes);
  } catch (error) {
    return new TextDecoder('utf-8').decode(bytes);
  }
};

const getPromptForLevel = (readingLevel) => {
  const map = {
    6: getSimplificationPrompt6,
    9: getSimplificationPrompt9,
    12: getSimplificationPrompt12,
    15: getSimplificationPrompt15,
    18: getSimplificationPrompt18,
  };
  return map[readingLevel] || getSimplificationPrompt6;
};

exports.handler = async (event, context) => {
  const { mode, text, sourceLang, targetLang, bookLang, studyLang, userLang, readingLevel, speakingRate, voiceName, languageCode, url, query } = JSON.parse(event.body || '{}');

  const openaiKey = process.env.OPENAI_API_KEY;
  const googleKey = process.env.GOOGLE_API_KEY;

  if (event.httpMethod === "OPTIONS") {
    return {
      statusCode: 200,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type",
      },
      body: "OK",
    };
  }

  try {
    switch (mode) {
      case 'translateOpenAI': {
        const prompt = `Translate the input sentence from ${sourceLang} to ${targetLang}. Return only the translated sentence, with no comments or other output. Input: ${text}`;
        const res = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${openaiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: OPENAI_MODEL,
            messages: [{ role: 'user', content: prompt }],
            max_tokens: 400,
            temperature: 0.3,
          }),
        });
        const data = await res.json();
        return {
          statusCode: 200,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "Content-Type",
          },
          body: JSON.stringify({ result: data.choices?.[0]?.message?.content || text }),
        };
      }

      case 'translateGoogle': {
        const res = await fetch(`https://translation.googleapis.com/language/translate/v2?key=${googleKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q: text, source: sourceLang, target: targetLang, format: 'text' }),
        });
        const data = await res.json();
        return {
          statusCode: 200,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "Content-Type",
          },
          body: JSON.stringify({ result: data.data?.translations?.[0]?.translatedText || text }),
        };
      }

      case 'simplify': {
        const promptFn = getPromptForLevel(readingLevel);
		const prompt = promptFn({
		  sourceText: text,
		  bookLanguage: bookLang,
		  studyLanguage: studyLang,
		});
        const res = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${openaiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: OPENAI_MODEL,
            messages: [{ role: 'user', content: prompt }],
            max_tokens: 400,
            temperature: 0.3,
          }),
        });
        const data = await res.json();
        return {
          statusCode: 200,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "Content-Type",
          },
          body: JSON.stringify({ result: data.choices?.[0]?.message?.content || null }),
        };
      }

      case 'getLanguages': {
        const res = await fetch(`https://translation.googleapis.com/language/translate/v2/languages?key=${googleKey}&target=${targetLang}`, {
          method: 'GET',
          headers: { 'Content-Type': 'application/json' },
        });
        const data = await res.json();
        return {
          statusCode: 200,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "Content-Type",
          },
          body: JSON.stringify({ result: data.data?.languages || [] }),
        };
      }

      case 'getGoogleVoices': {
        const res = await fetch(`https://texttospeech.googleapis.com/v1/voices?key=${googleKey}`, {
          method: 'GET',
          headers: { 'Content-Type': 'application/json' },
        });
        const data = await res.json();
        return {
          statusCode: 200,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "Content-Type",
          },
          body: JSON.stringify({ voices: data.voices || [] }),
        };
      }

      case 'searchGutenberg': {
        try {
          if (event.blobs) connectLambda(event);
          return bookResponse(200, { result: await searchGutenbergBooks(query) });
        } catch (error) {
          console.error('Gutenberg catalog search failed:', error);
          return bookResponse(503, { error: 'The Project Gutenberg catalog is temporarily unavailable. Please try again later.' });
        }
      }

      case 'fetchRemoteText': {
        let source;
        try {
          source = new URL(url);
        } catch {
          return bookResponse(400, { error: 'Invalid Gutenberg book URL' });
        }
        if (!GUTENBERG_HOSTS.has(source.hostname)) {
          return bookResponse(400, { error: 'Remote fetch host is not allowed' });
        }
        const fileUrl = getGutenbergFileUrl(source);
        if (!fileUrl) {
          return bookResponse(400, { error: 'This URL is not a supported Gutenberg book file' });
        }

        try {
          const res = await fetch(fileUrl, { redirect: 'error', timeout: 12000 });
          if (res.status === 404) {
            return bookResponse(404, { error: 'This book file is unavailable from Project Gutenberg.' });
          }
          if (!res.ok) {
            throw new Error(`Book source returned HTTP ${res.status}`);
          }

          return bookResponse(200, { result: await decodeResponseText(res) });
        } catch (error) {
          console.error('Gutenberg book fetch failed:', error);
          return bookResponse(503, { error: 'The Project Gutenberg book source is temporarily unavailable. Please try again later.' });
        }
      }

      case 'tts': {
        const ttsBody = {
          input: { text },
          voice: { languageCode, ssmlGender: 'FEMALE' },
          audioConfig: { audioEncoding: 'MP3', speakingRate: speakingRate || 1.0 },
        };
        if (voiceName) ttsBody.voice.name = voiceName;

        const res = await fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${googleKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(ttsBody),
        });
        const data = await res.json();
        return {
          statusCode: 200,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "Content-Type",
          },
          body: JSON.stringify({ result: data.audioContent || null }),
        };
      }

      default:
        return {
          statusCode: 400,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "Content-Type",
          },
          body: JSON.stringify({ error: 'Invalid mode' }),
        };
    }
  } catch (err) {
    return {
      statusCode: 500,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type",
      },
      body: JSON.stringify({ error: err.message }),
    };
  }
};
