/*! ui-kit 1.0.8 | Licenses: THIRD-PARTY-LICENSES.md
 */
// The color of the row under the mouse slides to the next row. At rest the row has it from the CSS. Only during a slide the row is without it, and ::before of the list shows it (src/elements.css).
(() => {
  const lists = '.table-container, .sidebar > nav > section, [role="menu"], [role="listbox"]';
  const pointerRows = '.table > tbody > tr, .sidebar > nav > section :is(li > a, li > button, summary):not([aria-current="page"], [data-active="true"])';
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  // [x, y, width, height, opacity] from the start of the content of the list. A menu is smaller while it opens.
  function placeOf(row, list) {
    const [inner, outer] = [row, list].map(element => element.getBoundingClientRect());
    const scale = outer.width / list.offsetWidth || 1;
    return [(inner.left - outer.left) / scale - list.clientLeft + list.scrollLeft, (inner.top - outer.top) / scale - list.clientTop + list.scrollTop, inner.width / scale, inner.height / scale, 1];
  }

  // Returns the function that takes the next row, or nothing when the mouse has left the rows.
  function createSlidingColor() {
    let current = {};
    function move(from, to, timing) {
      // Sizes and visibility keep the thread of the page busy, so a row of a table does without them (src/elements.css).
      const { list, radius } = current;
      const isOfTable = list.matches('.table-container');
      const [baseWidth, baseHeight] = isOfTable ? [1, 1] : to.slice(2, 4);
      const others = isOfTable ? {} : { width: `${baseWidth}px`, height: `${baseHeight}px`, borderRadius: radius };
      if (!isOfTable || !to[4]) others.visibility = 'visible';
      const frame = ([x, y, width, height, opacity]) => ({ transform: `translate(${x}px, ${y}px) scale(${width / baseWidth}, ${height / baseHeight})`, opacity, ...others });
      Object.assign(current, { from, to, area: list.animate([frame(from), frame(to)], { ...timing, pseudoElement: '::before' }) });
    }
    const hidden = place => [...place.slice(0, 4), 0];
    return (row = null) => {
      if (row === (current.row ?? null)) return;
      const { list: lastList, from, to, area, rowWithoutColor } = current;
      const progress = area?.playState === 'running' ? area.effect.getComputedTiming().progress : 1;
      const lastPlace = to?.map((value, index) => from[index] + (value - from[index]) * progress);
      rowWithoutColor?.cancel();
      area?.cancel();
      const list = row?.closest(lists);
      const { backgroundColor, borderRadius } = row ? getComputedStyle(row) : {};
      const hasSlidingColor = list && backgroundColor === getComputedStyle(list, '::before').color;
      if (lastList && lastList !== (hasSlidingColor && list)) move(lastPlace, hidden(to), { duration: 100 });
      current = { row };
      if (!hasSlidingColor) return;
      Object.assign(current, { list, radius: borderRadius });
      const place = placeOf(row, list);
      const isSlide = lastList === list;
      if (isSlide && reducedMotion.matches) return Object.assign(current, { from: place, to: place });
      const timing = isSlide ? { duration: 120, easing: 'cubic-bezier(.16, 1, .3, 1)' } : { duration: 100 };
      move(isSlide ? lastPlace : hidden(place), place, timing);
      current.rowWithoutColor = row.animate({ backgroundColor: ['transparent', 'transparent'] }, { delay: timing.duration, duration: 0, fill: 'backwards' });
    };
  }

  const followPointer = createSlidingColor();
  // Not pointerover: Firefox sets :hover after it.
  document.addEventListener('mouseover', event => followPointer(event.target.closest?.(pointerRows)));
  document.documentElement.addEventListener('mouseleave', () => followPointer());

  // Scripts of menus move the class "active", those of React a moment after the event. Each change comes here before the next picture.
  const followActive = createSlidingColor();
  new MutationObserver(changes => {
    const menu = changes.map(({ target }) => target.closest('[role="menu"], [role="listbox"]')).findLast(Boolean);
    if (menu) followActive(menu.querySelector('.active'));
  }).observe(document, { subtree: true, attributeFilter: ['class'] });
})();
