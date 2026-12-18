// Icon/splash PNGs are stored as base64 text so they can be pushed through
// the UTF-8-only GitHub connector; decode them on install (local + CI).
const fs = require('fs');
const path = require('path');
const assets = ['icon.png','adaptive-foreground.png','adaptive-background.png','adaptive-monochrome.png','splash-icon.png','notification-icon.png','developer-max.jpg'];
for (const name of assets) {
  const src = path.join(__dirname, '..', 'assets', name + '.b64');
  const dst = path.join(__dirname, '..', 'assets', name);
  if (fs.existsSync(src)) fs.writeFileSync(dst, Buffer.from(fs.readFileSync(src, 'utf8').trim(), 'base64'));
}
