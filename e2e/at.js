// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// Where a point of the game's own pixels is on the page, in any window (a wide one has the game in the middle).
export function gameToPage(page, gx, gy) {
  return page.evaluate(([x, y]) => {
    const c = document.getElementById('screen'), r = c.getBoundingClientRect(), k = r.width / c.width, p = window.partyWall;
    return { x: r.left + (p.layout.ox() + x) * k, y: r.top + (p.layout.oy() + y) * k };
  }, [gx, gy]);
}

// PLAY on the menu, tapped by a finger on a touch screen or clicked otherwise
export async function pressPlay(page, touch) {
  const y = await page.evaluate(() => window.partyWall.game.MENU_Y + 6);
  const at = await gameToPage(page, 60, y);
  if (touch) await page.touchscreen.tap(at.x, at.y);
  else await page.mouse.click(at.x, at.y);
}
