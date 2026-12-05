// 2026-12-05: public pages show the hours total only (no student or offer counts) and never the placeholder 「尚缺」.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mergeBoard, renderLanding, SITE_DESCRIPTION } from '../admin/render.js';

const text = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const read = f => JSON.parse(text('content/' + f));
const OLD = /370\+|1,800\+|\b374 (?:位|students)|\b171 (?:個|offers)|10,000\+|7,791/;

test('no student or offer counts on the landing page, /cv/, /teaching/ content or site description', () => {
  const site = read('site.json');
  const home = renderLanding(site, {});
  assert.ok(home.includes('12,000+'));
  assert.doesNotMatch(home, OLD);
  assert.doesNotMatch(SITE_DESCRIPTION, OLD);
  assert.doesNotMatch(text('cv/index.html'), OLD);
  assert.doesNotMatch(text('content/teaching.json'), OLD);
  assert.ok(text('cv/index.html').includes('12,000+ 小時'));
});

test('blog.json has no 「尚缺」 placeholder', () => {
  assert.equal(text('content/blog.json').includes('尚缺'), false);
});
