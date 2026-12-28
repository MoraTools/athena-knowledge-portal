/*! ui-kit 1.0.11 | Licenses: THIRD-PARTY-LICENSES.md
 */
// The plane of a contents list with data-variant="rail" flies along the rail to the new current link, and a list that scrolls keeps this link in view.
// No setup: it follows each change of aria-current in the whole page, also in a list that comes later. At rest the CSS draws everything.
{
  const railSelector = '.on-this-page[data-variant="rail"]';
  const flights = new WeakMap();

  const keepInView = (list, link) => {
    const [listBox, linkBox] = [list, link].map(element => element.getBoundingClientRect());
    const isInView = linkBox.top - linkBox.height >= listBox.top && linkBox.bottom + linkBox.height <= listBox.bottom;
    // 0 stops a smooth scroll to the link before.
    list.scrollBy(0, isInView ? 0 : (linkBox.top + linkBox.bottom - listBox.top - listBox.bottom) / 2);
  };

  // All places are distances to the place of the plane at the new link.
  const fly = (list, previousLink, link, translate, rotate) => {
    const { direction, top } = getComputedStyle(link, '::before');
    const startEdge = direction === 'rtl' ? 'right' : 'left';
    const linkBox = link.getBoundingClientRect();
    // The rail bends at the circle and at the end of each row.
    const bendsOf = row => {
      const box = row.getBoundingClientRect();
      const x = box[startEdge] - linkBox[startEdge];
      return [{ x, y: box.top - linkBox.top }, { x, y: box.bottom - linkBox.top - parseFloat(top) }];
    };
    const [previousPlace] = bendsOf(previousLink);
    const [planeX = 0, planeY = 0] = translate === 'none' ? [] : translate.split(' ').map(parseFloat);
    const start = { x: previousPlace.x + planeX, y: previousPlace.y + planeY };
    // An interrupted flight can be at the new link already.
    if (Math.abs(start.y) < 1) return;
    const isUp = start.y > 0;
    const bends = [...list.querySelectorAll('a')].flatMap(bendsOf).filter(({ y }) => (isUp ? y > 0 && y < start.y : y < 0 && y > start.y));
    const points = [start, ...(isUp ? bends.reverse() : bends), { x: 0, y: 0 }];
    const lengths = points.slice(1).map((to, index) => Math.hypot(to.x - points[index].x, to.y - points[index].y));
    const fullLength = lengths.reduce((sum, length) => sum + length);
    const keyframes = [{ offset: 0, translate: `${start.x}px ${start.y}px`, rotate }];
    let passedLength = 0;
    for (const [index, length] of lengths.entries()) {
      const [from, to] = [points[index], points[index + 1]];
      const angle = (isUp ? 180 : 0) - Math.atan((to.x - from.x) / (to.y - from.y)) * 180 / Math.PI;
      keyframes.push({ offset: (passedLength + length / 2) / fullLength, rotate: `${angle}deg` });
      passedLength += length;
      keyframes.push({ offset: passedLength / fullLength, translate: `${to.x}px ${to.y}px` });
    }
    keyframes.push({ offset: 1, rotate: isUp ? '180deg' : '0deg' });
    flights.set(list, link.animate(keyframes, { pseudoElement: '::before', duration: 450, easing: 'ease-out', fill: 'forwards' }));
  };

  new MutationObserver(records => {
    // The first record of a link has its value from before all changes: in the reversed order it is the one that stays in the map.
    const oldValues = [...new Map(records.reverse().map(({ target, oldValue }) => [target, oldValue]))];
    for (const list of new Set(records.map(({ target }) => target.closest(railSelector)))) {
      if (!list) continue;
      const link = list.querySelector('a[aria-current]');
      const previousLink = oldValues.find(([element, oldValue]) => oldValue !== null && list.contains(element))?.[0];
      if (link === previousLink) continue;
      const { translate, rotate } = previousLink ? getComputedStyle(previousLink, '::before') : {};
      flights.get(list)?.cancel();
      if (!link) continue;
      keepInView(list, link);
      if (previousLink && link.checkVisibility() && !matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)').matches) fly(list, previousLink, link, translate, rotate);
    }
  }).observe(document, { attributeFilter: ['aria-current'], attributeOldValue: true, subtree: true });

  // Links that the server marked.
  for (const link of document.querySelectorAll(`${railSelector} a[aria-current]`)) keepInView(link.closest(railSelector), link);
}
