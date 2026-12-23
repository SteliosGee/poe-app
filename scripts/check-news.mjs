#!/usr/bin/env node
/**
 * Checks the POE news feed and sends push notifications for new articles
 * through the Expo Push Service. Runs on a schedule in GitHub Actions.
 *
 * Environment:
 *   FIRESTORE_CREDENTIALS  Service account JSON (repository secret). Enables
 *                    reading every registered device token from the Firestore
 *                    `pushTokens` collection - apps register themselves, so
 *                    no manual token management is needed. If configured but
 *                    unreadable the run fails and retries next tick.
 *   EXPO_PUSH_TOKEN  Fallback Expo push token (repository secret), used when
 *                    Firestore is not configured or has no tokens yet.
 *   DRY_RUN=1        Print the push messages instead of sending them.
 *   STATE_FILE       State file path (default: .news-state.json).
 *
 * State only advances after the Expo Push Service accepted the messages, so a
 * failed run is retried on the next schedule tick.
 *
 * Firestore access uses only Node built-ins (crypto + fetch: service account
 * JWT -> OAuth token -> Firestore REST) so the workflow needs no npm install.
 */
import { createSign } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const FEED_URL = 'https://poe.org.gr/feed/';
const PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const CHANNEL_ID = 'poe-news';
const CRON_SOURCE = 'poe-cron';
const MAX_NEW_ARTICLES = 5;
const MAX_DEVICES_PER_RUN = 5000;
const EXPO_PUSH_BATCH_SIZE = 100;
const PUSH_TOKEN_REGEX = /^(Exponent|Expo)PushToken\[[A-Za-z0-9_-]{16,64}\]$/;
const STATE_FILE = process.env.STATE_FILE ?? '.news-state.json';

export function isValidPushToken(token) {
  return typeof token === 'string' && PUSH_TOKEN_REGEX.test(token);
}

export function maskToken(token) {
  return `…${typeof token === 'string' ? token.slice(-6) : ''}`;
}

export function chunkItems(items, size = EXPO_PUSH_BATCH_SIZE) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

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

function buildMessages(pairs) {
  return pairs.map(({ token, item }) => ({
    to: token,
    sound: 'default',
    title: 'Νέο Άρθρο - Π.Ο.Ε.',
    body: item.title,
    priority: 'high',
    channelId: CHANNEL_ID,
    data: { guid: item.guid, url: item.link, source: CRON_SOURCE },
  }));
}

/** Exchanges a service account key for an OAuth access token (RS256 JWT). */
async function getAccessToken(serviceAccount) {
  const now = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const signingInput = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
    iss: serviceAccount.client_email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  const jwt = `${signingInput}.${signer.sign(serviceAccount.private_key, 'base64url')}`;

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });
  if (!response.ok) {
    throw new Error(`OAuth token exchange failed: HTTP ${response.status}`);
  }
  return (await response.json()).access_token;
}

function firestoreUrl(serviceAccount, collection, documentId) {
  const base =
    `https://firestore.googleapis.com/v1/projects/${serviceAccount.project_id}` +
    '/databases/(default)/documents/' +
    collection;
  return documentId ? `${base}/${encodeURIComponent(documentId)}` : base;
}

/** Reads all `pushTokens` documents. Throws on auth/API errors (caller retries next tick). */
async function readFirestoreTokens(serviceAccount) {
  const accessToken = await getAccessToken(serviceAccount);
  const tokens = [];
  const invalidDocIds = [];
  let pageToken = '';
  do {
    const url = new URL(firestoreUrl(serviceAccount, 'pushTokens'));
    url.searchParams.set('pageSize', '300');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const response = await fetch(url, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) {
      throw new Error(`Firestore read failed: HTTP ${response.status}`);
    }
    const body = await response.json();
    for (const document of body.documents ?? []) {
      const value = document.fields?.token?.stringValue;
      if (isValidPushToken(value)) {
        tokens.push(value);
      } else {
        const docId =
          typeof document.name === 'string' ? document.name.split('/').pop() : '';
        if (docId) invalidDocIds.push(docId);
      }
    }
    pageToken = body.nextPageToken ?? '';
  } while (pageToken);
  console.log(
    `Firestore: ${tokens.length} valid token(s), ${invalidDocIds.length} invalid token document(s).`
  );
  return { tokens, invalidDocIds, accessToken };
}

/** Removes a stale (or malformed) token document from Firestore. */
async function pruneToken(serviceAccount, accessToken, documentId, kind) {
  try {
    const response = await fetch(firestoreUrl(serviceAccount, 'pushTokens', documentId), {
      method: 'DELETE',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (response.ok || response.status === 404) {
      console.log(`Pruned ${kind} from Firestore: ${maskToken(documentId)}`);
    } else {
      console.warn(`::warning::Pruning ${kind} failed: HTTP ${response.status}`);
    }
  } catch (error) {
    console.warn(`::warning::Pruning ${kind} failed: ${error instanceof Error ? error.message : error}`);
  }
}

/** Removes a token that Expo reports as DeviceNotRegistered (app uninstalled). */
async function pruneDeadToken(serviceAccount, accessToken, token) {
  await pruneToken(serviceAccount, accessToken, token, 'unregistered token');
}

/** Removes a document whose token field is missing or malformed. */
async function pruneInvalidToken(serviceAccount, accessToken, documentId) {
  await pruneToken(serviceAccount, accessToken, documentId, 'invalid token document');
}

/**
 * Resolves the push targets for this run. Firestore is authoritative when
 * configured; the env token is a fallback for a fresh project (no app has
 * registered yet) or when Firestore is not configured at all.
 */
async function getPushTargets(dryRun) {
  const tokens = [];
  let serviceAccount = null;
  let accessToken = null;

  const rawCredentials = process.env.FIRESTORE_CREDENTIALS;
  if (rawCredentials) {
    let parsed;
    try {
      parsed = JSON.parse(rawCredentials);
    } catch {
      throw new Error('FIRESTORE_CREDENTIALS is not valid JSON');
    }
    const result = await readFirestoreTokens(parsed);
    tokens.push(...result.tokens);
    accessToken = result.accessToken;
    serviceAccount = parsed;
    for (const docId of result.invalidDocIds) {
      await pruneInvalidToken(serviceAccount, accessToken, docId);
    }
    console.log(`Firestore: found ${result.tokens.length} registered valid token(s).`);
  }

  if (tokens.length === 0) {
    const fallback = process.env.EXPO_PUSH_TOKEN;
    if (fallback) {
      tokens.push(fallback);
      console.log('Using EXPO_PUSH_TOKEN fallback.');
    } else if (dryRun) {
      tokens.push('DRY_RUN_TOKEN');
    }
  }

  const uniqueTokens = [...new Set(tokens)];
  if (uniqueTokens.length > MAX_DEVICES_PER_RUN) {
    console.warn(
      `::warning::Found ${uniqueTokens.length} valid push tokens; processing only the first ${MAX_DEVICES_PER_RUN} this run.`
    );
    return {
      tokens: uniqueTokens.slice(0, MAX_DEVICES_PER_RUN),
      serviceAccount,
      accessToken,
    };
  }
  return { tokens: uniqueTokens, serviceAccount, accessToken };
}

async function main() {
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

  const { tokens, serviceAccount, accessToken } = await getPushTargets(dryRun);

  if (tokens.length === 0) {
    console.log(
      `::warning::No push tokens available (FIRESTORE_CREDENTIALS / EXPO_PUSH_TOKEN not configured) - skipping ${newItems.length} new article(s).`
    );
    return;
  }

  // One message per (device token, new article) pair.
  const pairs = tokens.flatMap(token => newItems.map(item => ({ token, item })));
  const messages = buildMessages(pairs);

  if (dryRun) {
    console.log(`Would send ${messages.length} message(s):`);
    console.log(
      JSON.stringify(
        messages.map(message => ({ ...message, to: maskToken(message.to) })),
        null,
        2
      )
    );
    return;
  }

  const tickets = [];
  const ticketPairs = [];
  const failed = [];
  const batches = chunkItems(messages, EXPO_PUSH_BATCH_SIZE);

  for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
    const messageBatch = batches[batchIndex];
    const offset = batchIndex * EXPO_PUSH_BATCH_SIZE;
    const pairBatch = pairs.slice(offset, offset + messageBatch.length);

    const pushResponse = await fetch(PUSH_URL, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
      },
      body: JSON.stringify(messageBatch),
    });
    if (!pushResponse.ok) {
      throw new Error(`Push API request failed: HTTP ${pushResponse.status}`);
    }

    const result = await pushResponse.json();
    if (Array.isArray(result.errors) && result.errors.length > 0) {
      throw new Error(`Push API errors: ${JSON.stringify(result.errors)}`);
    }

    const batchTickets = Array.isArray(result.data) ? result.data : [];
    for (let i = 0; i < batchTickets.length; i++) {
      const ticket = batchTickets[i];
      tickets.push(ticket);
      ticketPairs.push(pairBatch[i]);
      if (ticket.status === 'error') {
        failed.push(ticket);
        console.error(`Push ticket error: ${ticket.message} ${JSON.stringify(ticket.details ?? {})}`);
      }
    }
  }

  // Drop tokens Expo no longer recognizes (app uninstalled / reinstalled).
  if (serviceAccount && accessToken) {
    for (let i = 0; i < tickets.length; i++) {
      const ticket = tickets[i];
      if (ticket.status === 'error' && ticket.details?.error === 'DeviceNotRegistered') {
        const token = ticketPairs[i]?.token;
        if (token) await pruneDeadToken(serviceAccount, accessToken, token);
      }
    }
  }

  if (failed.length === tickets.length) {
    throw new Error('Every push ticket failed - state left untouched for a retry.');
  }

  const newState = await writeState(newItems[0].guid);
  console.log(
    `Sent ${tickets.length - failed.length}/${tickets.length} notification(s) to ${tokens.length} device(s); state -> ${newState.lastPushedGuid}`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
