#!/usr/bin/env node
/**
 * Checks the POE news feed and sends push notifications for new articles
 * through the Expo Push Service. Runs on a schedule in GitHub Actions.
 *
 * Environment:
 *   EXPO_PUSH_TOKEN  Expo push token of the device (repository secret).
 *                    Without it the run warns and exits without advancing state.
 *   DRY_RUN=1        Print the push messages instead of sending them.
 *   STATE_FILE       State file path (default: .news-state.json).
 *
 * State only advances after the Expo Push Service accepted the messages, so a
 * failed run is retried on the next schedule tick.
 */
import { readFile, writeFile } from 'node:fs/promises';

const FEED_URL = 'https://poe.org.gr/feed/';
const PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const CHANNEL_ID = 'poe-news';
const CRON_SOURCE = 'poe-cron';
const MAX_NEW_ARTICLES = 5;
const STATE_FILE = process.env.STATE_FILE ?? '.news-state.json';

function decodeEntities(text) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#8211;/g, '–')
    .replace(/&#8212;/g, '—')
    .replace(/&#8216;/g, '\u2018')
    .replace(/&#8217;/g, '\u2019')
    .replace(/&#8220;/g, '\u201C')
    .replace(/&#8221;/g, '\u201D')
    .replace(/&#[0-9]+;/g, m => String.fromCharCode(parseInt(m.slice(2, -1), 10)));
}

function parseXmlValue(xml, tag) {
  const regex = new RegExp(
    `<${tag}[^>]*><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></${tag}>|<${tag}[^>]*>([\\s\\S]*?)</${tag}>`,
    'i'
  );
  const match = xml.match(regex);
  if (!match) return '';
  return decodeEntities((match[1] || match[2] || '').trim());
}

function parseItems(xml) {
  const items = [];
  const itemRegex = /<item[^>]*>([\s\S]*?)<\/item>/gi;
  let match;
  while ((match = itemRegex.exec(xml)) !== null) {
    const itemXml = match[1];
    const title = parseXmlValue(itemXml, 'title');
    const link = parseXmlValue(itemXml, 'link');
    const guid = parseXmlValue(itemXml, 'guid') || link;
    const description = parseXmlValue(itemXml, 'description').substring(0, 200);
    if (title && link) items.push({ title, link, guid, description });
  }
  return items;
}

async function readState() {
  try {
    const parsed = JSON.parse(await readFile(STATE_FILE, 'utf8'));
    return typeof parsed?.lastPushedGuid === 'string' ? parsed : { lastPushedGuid: '' };
  } catch {
    return { lastPushedGuid: '' };
  }
}

async function writeState(lastPushedGuid) {
  const state = { lastPushedGuid, updatedAt: new Date().toISOString() };
  await writeFile(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
  return state;
}

function buildMessages(items, token) {
  return items.map(item => ({
    to: token,
    sound: 'default',
    title: 'Νέο Άρθρο - Π.Ο.Ε.',
    body: item.title,
    priority: 'high',
    channelId: CHANNEL_ID,
    data: { guid: item.guid, url: item.link, source: CRON_SOURCE },
  }));
}

async function main() {
  const token = process.env.EXPO_PUSH_TOKEN ?? '';
  const dryRun = process.env.DRY_RUN === '1';

  const response = await fetch(FEED_URL);
  if (!response.ok) throw new Error(`Feed request failed: HTTP ${response.status}`);
  const items = parseItems(await response.text());
  if (items.length === 0) throw new Error('Feed parsed to zero items');

  const state = await readState();

  if (!state.lastPushedGuid) {
    // First run: remember the current newest article instead of notifying
    // about the whole back catalogue.
    if (dryRun) {
      console.log(`(dry run) would bootstrap state at ${items[0].guid}`);
      return;
    }
    await writeState(items[0].guid);
    console.log(`Bootstrapped state at ${items[0].guid}`);
    return;
  }

  const newItems = [];
  for (const item of items) {
    if (item.guid === state.lastPushedGuid) break;
    newItems.push(item);
    if (newItems.length >= MAX_NEW_ARTICLES) break;
  }

  if (newItems.length === 0) {
    console.log('No new articles.');
    return;
  }

  const messages = buildMessages(newItems, token);

  if (dryRun) {
    console.log(`Would send ${messages.length} message(s):`);
    console.log(JSON.stringify(messages, null, 2));
    return;
  }

  if (!token) {
    console.log(
      `::warning::EXPO_PUSH_TOKEN is not configured - skipping ${newItems.length} new article(s). Add the repository secret to enable push notifications.`
    );
    return;
  }

  const pushResponse = await fetch(PUSH_URL, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
    },
    body: JSON.stringify(messages),
  });
  if (!pushResponse.ok) {
    throw new Error(`Push API request failed: HTTP ${pushResponse.status}`);
  }

  const result = await pushResponse.json();
  if (Array.isArray(result.errors) && result.errors.length > 0) {
    throw new Error(`Push API errors: ${JSON.stringify(result.errors)}`);
  }

  const tickets = Array.isArray(result.data) ? result.data : [];
  const failed = tickets.filter(ticket => ticket.status === 'error');
  for (const ticket of failed) {
    console.error(`Push ticket error: ${ticket.message} ${JSON.stringify(ticket.details ?? {})}`);
  }
  if (failed.length === tickets.length) {
    throw new Error('Every push ticket failed - state left untouched for a retry.');
  }

  const newState = await writeState(newItems[0].guid);
  console.log(
    `Sent ${tickets.length - failed.length}/${tickets.length} notification(s); state -> ${newState.lastPushedGuid}`
  );
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
