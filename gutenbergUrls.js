const GUTENBERG_MIRROR = 'https://gutenberg.pglaf.org';
const GUTENBERG_HOSTS = new Set([
  'www.gutenberg.org',
  'gutenberg.org',
  'gutenberg.net.au'
]);

const getGutenbergFileUrl = (source) => {
  if (!GUTENBERG_HOSTS.has(source.hostname) ||
      !['http:', 'https:'].includes(source.protocol) ||
      source.port || source.username || source.password) {
    return null;
  }

  if (source.hostname === 'gutenberg.net.au') {
    return `https://gutenberg.net.au${source.pathname}${source.search}${source.hash}`;
  }

  const file = source.pathname.match(/^\/files\/([1-9]\d*)\/(.+)$/);
  if (file) {
    // The mirror nests each ebook by all but the final digit of its ID.
    const [, id, filename] = file;
    const directories = id.slice(0, -1).split('').join('/') || '0';
    return `${GUTENBERG_MIRROR}/${directories}/${id}/${filename}${source.search}${source.hash}`;
  }

  if (/^\/cache\/epub\/[1-9]\d*\/.+/.test(source.pathname)) {
    return `${GUTENBERG_MIRROR}${source.pathname}${source.search}${source.hash}`;
  }

  return null;
};

module.exports = { GUTENBERG_HOSTS, GUTENBERG_MIRROR, getGutenbergFileUrl };
