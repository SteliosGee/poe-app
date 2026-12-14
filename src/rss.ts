const RSS_FEED_URL = 'https://poe.org.gr/feed/';

export const MAX_NEW_ARTICLES = 5;

export interface RSSItem {
  title: string;
  link: string;
  description: string;
  pubDate: string;
  guid: string;
  categories: string[];
}

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#8211;/g, '–').replace(/&#8212;/g, '—')
    .replace(/&#8216;/g, '\u2018').replace(/&#8217;/g, '\u2019')
    .replace(/&#8220;/g, '\u201C').replace(/&#8221;/g, '\u201D')
    .replace(/&#[0-9]+;/g, (m) => String.fromCharCode(parseInt(m.slice(2, -1))));
}

function parseXMLValue(xml: string, tag: string): string {
  const regex = new RegExp(`<${tag}[^>]*><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></${tag}>|<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i');
  const match = xml.match(regex);
  if (!match) return '';
  return decodeEntities((match[1] || match[2] || '').trim());
}

function parseItems(xml: string): RSSItem[] {
  const items: RSSItem[] = [];
  const itemRegex = /<item[^>]*>([\s\S]*?)<\/item>/gi;
  let itemMatch;
  while ((itemMatch = itemRegex.exec(xml)) !== null) {
    const itemXml = itemMatch[1];
    const title = parseXMLValue(itemXml, 'title');
    const link = parseXMLValue(itemXml, 'link');
    const description = parseXMLValue(itemXml, 'description').substring(0, 200);
    const pubDate = parseXMLValue(itemXml, 'pubDate');
    const guid = parseXMLValue(itemXml, 'guid') || link;
    const categories: string[] = [];
    const catRegex = new RegExp('<category[^>]*><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></category>|<category[^>]*>([^<]+)</category>', 'gi');
    let catMatch;
    while ((catMatch = catRegex.exec(itemXml)) !== null) {
      categories.push((catMatch[1] || catMatch[2] || '').trim());
    }
    if (title && link) items.push({ title, link, description, pubDate, guid, categories });
  }
  return items;
}

export async function fetchRSSFeed(): Promise<RSSItem[]> {
  try {
    const response = await fetch(RSS_FEED_URL);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return parseItems(await response.text());
  } catch (error) {
    console.error('Failed to fetch RSS:', error);
    return [];
  }
}

export function getNewItems(
  items: RSSItem[],
  lastSeenGuid: string,
  limit: number = MAX_NEW_ARTICLES
): RSSItem[] {
  if (!lastSeenGuid) return items.slice(0, 1);
  const newItems: RSSItem[] = [];
  for (const item of items) {
    if (item.guid === lastSeenGuid) break;
    newItems.push(item);
    if (newItems.length >= limit) break;
  }
  return newItems;
}
