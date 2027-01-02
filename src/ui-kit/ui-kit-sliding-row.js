/*! ui-kit 1.2.0 | Licenses: THIRD-PARTY-LICENSES.md
 */
// The color of the row under the mouse slides to the next row. At rest the row has it from the CSS. Only during a slide the row is without it, and ::before of the list shows it (src/elements.css).
(() => {
  const lists = '.table-container, .sliding-rows, .sidebar > nav > section, [role="menu"], [role="listbox"]';
  const pointerRows = '.table > tbody > tr, .sliding-rows .item, .sliding-rows > *, .sidebar > nav > section :is(li > a, li > button, summary):not([aria-current="page"], [data-active="true"], ul[popover] *)';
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
      // Sizes and visibility keep the thread of the page busy, so a square row of a table or list does without them (src/elements.css). A scale would make round corners oval.
      const { list, radius } = current;
      const isSquare = radius === '0px' && list.matches('.table-container, .sliding-rows');
      const [baseWidth, baseHeight] = isSquare ? [1, 1] : to.slice(2, 4);
      const others = isSquare ? {} : { width: `${baseWidth}px`, height: `${baseHeight}px`, borderRadius: radius };
      if (!isSquare || !to[4]) others.visibility = 'visible';
      const frame = ([x, y, width, height, opacity]) => ({ transform: `translate(${x}px, ${y}px) scale(${width / baseWidth}, ${height / baseHeight})`, opacity, ...others });
      Object.assign(current, { from, to, area: list.animate([frame(from), frame(to)], { ...timing, pseudoElement: '::before' }) });
    }
    const hidden = place => [...place.slice(0, 4), 0];
    return (row = null) => {
      if (row === (current.row ?? null)) return;
      const { from, to, area, rowWithoutColor } = current;
      const progress = area?.playState === 'running' ? area.effect.getComputedTiming().progress : 1;
      const lastPlace = to?.map((value, index) => from[index] + (value - from[index]) * progress);
      // In the gap between two rows the color begins to go away. It slides on when the next row comes before it is gone.
      const lastList = lastPlace?.[4] ? current.list : undefined;
      rowWithoutColor?.cancel();
      area?.cancel();
      const list = row?.closest(lists);
      const { backgroundColor, borderRadius } = row ? getComputedStyle(row) : {};
      const hasSlidingColor = list && backgroundColor === getComputedStyle(list, '::before').color;
      if (lastList && lastList !== (hasSlidingColor && list)) move(lastPlace, hidden(to), { duration: 100 });
      current.row = row;
      if (!hasSlidingColor) return;
      current = { row, list, radius: borderRadius };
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
