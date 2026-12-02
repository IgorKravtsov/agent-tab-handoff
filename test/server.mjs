#!/usr/bin/env node
// Local test site for an end-to-end handoff check.
//   node test/server.mjs            -> http://localhost:8765
// /login sets an HttpOnly session cookie, a SameSite=Lax cookie with an expiry
// and a __Host- Secure cookie. The page keeps a cart in localStorage and a
// checkout step in sessionStorage. An inline script in <head> records what web
// storage looked like before any other page code ran, and (like many shops)
// resets the cart to [] if it is missing, so a late storage write would lose.

import http from 'node:http';
import crypto from 'node:crypto';

const PORT = Number(process.env.PORT || 8765);

const parseCookies = (h = '') =>
  Object.fromEntries(h.split(/;\s*/).filter(Boolean).map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)]));

const page = (cookies) => `<!doctype html>
<html><head><meta charset="utf-8"><title>Handoff test</title>
<script>
  window.__early = { cart: localStorage.getItem('cart'), step: sessionStorage.getItem('step') };
  if (localStorage.getItem('cart') === null) localStorage.setItem('cart', '[]');
</script>
<style>body{font:15px -apple-system,sans-serif;margin:24px;max-width:640px} code{background:#eee;padding:1px 4px} td{padding:2px 10px 2px 0}</style>
</head><body>
<h1>Handoff test</h1>
<table>
<tr><td>Server saw sid (HttpOnly)</td><td><code id="sid">${cookies.sid ? 'sid…' + cookies.sid.slice(-6) : 'none'}</code></td></tr>
<tr><td>Server saw pref (Lax, expires)</td><td><code id="pref">${cookies.pref || 'none'}</code></td></tr>
<tr><td>Server saw __Host-tok (Secure)</td><td><code id="tok">${cookies['__Host-tok'] ? 'tok…' + cookies['__Host-tok'].slice(-6) : 'none'}</code></td></tr>
<tr><td>localStorage.cart before page code</td><td><code id="early-cart"></code></td></tr>
<tr><td>sessionStorage.step before page code</td><td><code id="early-step"></code></td></tr>
<tr><td>localStorage.cart now</td><td><code id="cart"></code></td></tr>
</table>
<p><a href="/login">Log in</a> · <button id="add">Add item</button> · <button id="checkout">Go to checkout step</button></p>
<script>
  const show = () => {
    document.getElementById('early-cart').textContent = String(__early.cart);
    document.getElementById('early-step').textContent = String(__early.step);
    document.getElementById('cart').textContent = localStorage.getItem('cart');
  };
  document.getElementById('add').onclick = () => {
    const cart = JSON.parse(localStorage.getItem('cart') || '[]');
    cart.push('item-' + (cart.length + 1));
    localStorage.setItem('cart', JSON.stringify(cart));
    show();
  };
  document.getElementById('checkout').onclick = () => { sessionStorage.setItem('step', 'checkout'); };
  show();
</script>
</body></html>`;

http
  .createServer((req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      return res.end('User-agent: *\nDisallow:\n');
    }
    if (url.pathname === '/login') {
      const rnd = () => crypto.randomBytes(12).toString('hex');
      res.writeHead(302, {
        location: '/',
        'set-cookie': [
          `sid=${rnd()}; Path=/; HttpOnly; SameSite=Strict`,
          `pref=dark-${rnd().slice(0, 4)}; Path=/; Max-Age=3600; SameSite=Lax`,
          `__Host-tok=${rnd()}; Path=/; Secure; HttpOnly; SameSite=Lax`,
        ],
      });
      return res.end();
    }
    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(page(parseCookies(req.headers.cookie)));
    }
    res.writeHead(404).end();
  })
  .listen(PORT, '127.0.0.1', () => console.log(`handoff test site: http://localhost:${PORT}`));
