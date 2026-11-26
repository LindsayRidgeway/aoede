// apiServices.js - API service functions for Aoede

const NETLIFY_ENDPOINT = process.env.EXPO_PUBLIC_AOEDE_API_URL ||
  "https://aoede-site.netlify.app/.netlify/functions/aoedeapi";

// Global cache for supported languages
let supportedLanguagesCache = null;

function postAoedeAPI(payload, signal) {
  return fetch(NETLIFY_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}

async function callAoedeAPI(payload) {
  try {
    const response = await postAoedeAPI(payload);
    const data = await response.json();
    return data.result;
  } catch (error) {
    console.error("API call failed:", error);
    return null;
  }
}

async function callBookAPI(payload, signal) {
  const response = await postAoedeAPI(payload, signal);
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.error || `Aoede's book service returned HTTP ${response.status}.`);
    error.status = response.status;
    throw error;
  }
  if (!data || data.result == null) {
    throw new Error("Aoede's book service returned no content.");
  }
  return data.result;
}

export async function apiTranslateSentenceCheap(text, sourceLang, targetLang) {
  return await callAoedeAPI({
    mode: "translateOpenAI",
    text,
    sourceLang,
    targetLang,
  });
}

export async function apiTranslateSentenceFast(text, sourceLang, targetLang) {
  return await callAoedeAPI({
    mode: "translateGoogle",
    text,
    sourceLang,
    targetLang,
  });
}

export async function apiTranslateAndSimplifySentence(text, bookLang, studyLang, userLang, readingLevel) {
  return await callAoedeAPI({
    mode: "simplify",
    text,
    bookLang,
    studyLang,
    userLang,
    readingLevel,
  });
}

export async function apiGetSupportedLanguages(targetLang = "en") {
  return await callAoedeAPI({
    mode: "getLanguages",
    targetLang,
  });
}

export async function apiGetGoogleVoices() {
  return await callAoedeAPI({
    mode: "getGoogleVoices",
  });
}

export async function apiFetchRemoteText(url, signal) {
  return await callBookAPI({
    mode: "fetchRemoteText",
    url,
  }, signal);
}

export async function apiSearchGutenberg(query, signal) {
  return await callBookAPI({ mode: "searchGutenberg", query }, signal);
}

export async function apiTextToSpeech(text, languageCode, speakingRate = 1.0, voiceName = null) {
  return await callAoedeAPI({
    mode: "tts",
    text,
    languageCode,
    speakingRate,
    voiceName,
  });
}
