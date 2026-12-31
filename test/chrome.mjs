// Starts an installed Chrome/Chromium for the page tests, icons and screenshots.
// Looks at $CHROME first, then for a normal Chrome install, then for Playwright's own copy.
import { chromium } from 'playwright-core';

export async function launchChrome() {
  const args = ['--autoplay-policy=no-user-gesture-required'];
  const ways = [process.env.CHROME && { executablePath: process.env.CHROME }, { channel: 'chrome' }, { channel: 'chromium' }, {}].filter(Boolean);
  let last;
  for (const way of ways) {
    try { return await chromium.launch({ ...way, args }); } catch (e) { last = e; }
  }
  throw new Error('No Chrome found. Install Google Chrome or set CHROME=/path/to/chrome\n' + String(last).split('\n')[0]);
}
