// fetchUtils.js - Gutenberg fetch helper for Aoede (Web Only)
import { apiFetchRemoteText } from './apiServices';
import { GUTENBERG_HOSTS } from './gutenbergUrls';

export const fetchUrl = async (url, signal) => {
  const parsedUrl = new URL(url);

  if (!GUTENBERG_HOSTS.has(parsedUrl.hostname)) {
    throw new Error(`Unsupported fetch host: ${parsedUrl.hostname}`);
  }

  const remoteText = await apiFetchRemoteText(url, signal);
  if (!remoteText) {
    throw new Error('Remote fetch returned empty content');
  }

  return remoteText;
};
