/*! ui-kit 1.0.11 | Licenses: THIRD-PARTY-LICENSES.md
 */
// <thinking-orb aria-hidden="true"></thinking-orb>: a ball of moving dots in the text color. Works without ui-kit.js. The browser itself starts and stops each orb, also one that is added later.
{
  const lessMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const visibleOrbs = new Set();
  let isRunning = false;

  // One loop for all orbs. About 30 pictures a second: at 64 px no dot moves more than a pixel between two.
  function drawAll(time) {
    isRunning = visibleOrbs.size > 0 && !lessMotion.matches && !document.hidden;
    for (const orb of visibleOrbs) orb.draw(lessMotion.matches ? 0 : time / 1000);
    if (isRunning) setTimeout(requestAnimationFrame, 25, drawAll);
  }
  function start() {
    if (isRunning) return;
    isRunning = true;
    requestAnimationFrame(drawAll);
  }

  const sizeObserver = new ResizeObserver(entries => {
    for (const { target, contentRect } of entries) target.boxWidth = contentRect.width;
    start();
  });
  const visibilityObserver = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) visibleOrbs[isIntersecting && target.isConnected ? 'add' : 'delete'](target);
    start();
  });
  lessMotion.addEventListener('change', start);
  // Firefox draws about one picture a second in a hidden tab.
  document.addEventListener('visibilitychange', start);
  // The still picture: the zoom of the page changed.
  addEventListener('resize', start);

  customElements.define('thinking-orb', class extends HTMLElement {
    boxWidth = 0;
    #style = getComputedStyle(this);
    #canvas = document.createElement('canvas');
    // Each pixel comes from the script: a canvas in the memory of the graphics card would take twice the time.
    #context = this.#canvas.getContext('2d', { willReadFrequently: true });
    #picture;

    constructor() {
      super();
      // In a shadow root, so that React and Leptos find their own HTML unchanged.
      Object.assign(this.#canvas.style, { display: 'block', width: '100%', height: '100%' });
      this.attachShadow({ mode: 'open' }).append(this.#canvas);
      // The still picture: elements.css gives the color a transition of 1 ms, its end tells that the color changed.
      this.addEventListener('transitionend', start);
    }
    connectedCallback() {
      sizeObserver.observe(this);
      visibilityObserver.observe(this);
    }
    disconnectedCallback() {
      sizeObserver.unobserve(this);
      visibilityObserver.unobserve(this);
      visibleOrbs.delete(this);
    }

    // The dots stand in rows on a belt around a ball. The belt leans to the viewer: its near side is the upper half of the picture, its far side the lower half.
    // Two waves run around the belt in opposite directions and move each dot up and down. The first one reaches each row a little later, so the rows come close together and part again.
    draw(time) {
      const size = Math.round(this.boxWidth * devicePixelRatio);
      if (!size) return;
      const context = this.#context;
      // A new canvas is already 300 px wide.
      if (!this.#picture || this.#canvas.width !== size) {
        this.#canvas.width = this.#canvas.height = size;
        this.#picture = context.createImageData(size, size);
        context.globalCompositeOperation = 'source-in';
      }
      const { data } = this.#picture;
      data.fill(0);

      // A small orb has fewer, larger and stronger dots: 5 rows at 20 px, 12 from 64 px.
      const rows = Math.min(12, Math.round(2 + this.boxWidth / 6.4));
      const columns = Math.min(44, 4 * rows);
      const strengthExponent = (rows + 2) / 14;
      const rowDistance = 0.77 / (rows - 1);
      const ballRadius = 0.47 * size;
      const leanSine = Math.sin(0.72);
      const leanCosine = Math.cos(0.72);
      for (let column = 0; column < columns; column++) {
        const angle = 2 * Math.PI * column / columns;
        const angleSine = Math.sin(angle);
        const angleCosine = Math.cos(angle);
        const secondWave = 0.064 * Math.sin(5 * angle - 2.6 * time);
        for (let row = 0; row < rows; row++) {
          const place = row / (rows - 1) - 0.5;
          const latitude = 0.77 * place + 0.146 * Math.sin(3 * angle + 4 * time + 2.56 * place + 4.8) + secondWave;
          const height = Math.sin(latitude);
          const distanceFromAxis = Math.cos(latitude);
          const x = size / 2 + ballRadius * distanceFromAxis * angleSine;
          const y = size / 2 - ballRadius * (height * leanCosine + distanceFromAxis * angleCosine * leanSine);
          // 0 at the back of the ball, 1 at its front.
          const nearness = (1 + distanceFromAxis * angleCosine * leanCosine - height * leanSine) / 2;
          let radius = ballRadius * rowDistance * (0.16 + 0.29 * nearness);
          let strength = (0.14 + 0.34 * nearness + 0.36 * nearness ** 2) ** strengthExponent;
          // Smaller than a pixel: paler instead.
          if (radius < 0.7) {
            strength *= (radius / 0.7) ** 2;
            radius = 0.7;
          }
          const reach = radius + 0.5;
          const lastX = Math.floor(x + reach - 0.5);
          const lastY = Math.floor(y + reach - 0.5);
          for (let pixelY = Math.ceil(y - reach - 0.5); pixelY <= lastY; pixelY++) {
            for (let pixelX = Math.ceil(x - reach - 0.5); pixelX <= lastX; pixelX++) {
              const cover = reach - Math.sqrt((pixelX + 0.5 - x) ** 2 + (pixelY + 0.5 - y) ** 2);
              if (cover <= 0) continue;
              const alpha = 4 * (pixelY * size + pixelX) + 3;
              data[alpha] += (255 - data[alpha]) * strength * Math.min(1, cover);
            }
          }
        }
      }
      context.putImageData(this.#picture, 0, 0);
      context.fillStyle = this.#style.color;
      context.fillRect(0, 0, size, size);
    }
  });
}
