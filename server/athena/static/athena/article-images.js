/* Native Markdown or HTML textarea: each pending image has its own replaceable marker. */
(function () {
  // Sends a file to the server and returns its answer; share-image.js uses this too. The advice ends the two
  // connection errors, which suite-i18n.js translates as whole texts.
  window.athenaUploadFile = async (textarea, file, advice) => {
    const data = new FormData();
    data.append('file', file);
    if (textarea.dataset.imageArticleId) data.append('article_id', textarea.dataset.imageArticleId);
    const csrf = textarea.form.querySelector('input[name="csrfmiddlewaretoken"]');
    let response;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        response = await fetch(textarea.dataset.imageUploadUrl, {
          method: 'POST', credentials: 'same-origin', headers: { 'X-CSRFToken': csrf ? csrf.value : '' }, body: data
        });
      } catch (_) {
        throw new Error(`No se pudo conectar con el servidor. ${advice}`);
      }
      if (response.status !== 503 || attempt === 2) break;
      const seconds = Number(response.headers.get('Retry-After')) || 2;
      await new Promise(resolve => setTimeout(resolve, Math.min(10, Math.max(1, seconds)) * 1000));
    }
    let result;
    try { result = await response.json(); } catch (_) {
      throw new Error(`El servidor no respondió. ${advice}`);
    }
    if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'No se pudo subir la imagen. Intente de nuevo.');
    return result;
  };

  function attachArticleImages(textarea) {
    const form = textarea.form;
    if (!form || !textarea.dataset.imageUploadUrl || textarea.disabled || textarea.readOnly) return;
    const tools = document.createElement('div');
    tools.className = 'article-image-tools';
    tools.innerHTML = '<button type="button" class="btn" data-variant="outline">Insertar imagen</button>'
      + '<input type="file" accept="image/png,image/jpeg,image/webp,image/gif,video/mp4" multiple hidden>'
      + '<span id="article-image-status" class="article-image-status" role="status" aria-live="polite"></span>';
    const [button, picker, status] = tools.children;
    textarea.after(tools);  // The field itself is never moved: a moved field is drawn again and loses the cursor.
    textarea.setAttribute('aria-describedby', [textarea.getAttribute('aria-describedby'), status.id].filter(Boolean).join(' '));

    let pending = 0;
    let errorText = '';
    const queue = [];
    let uploading = false;
    const disabled = new Map();
    function message(text, error = false) {
      status.textContent = text;
      status.classList.toggle('error-text', error);
    }
    function update() {
      if (pending) {
        for (const submit of form.querySelectorAll('input[type="submit"],button[type="submit"]')) {
          if (!disabled.has(submit)) disabled.set(submit, submit.disabled);
          submit.disabled = true;
        }
        textarea.setAttribute('aria-busy', 'true');
        message(`Subiendo ${pending} ${pending === 1 ? 'imagen' : 'imágenes'}. Puede seguir escribiendo; espere para guardar.`);
      } else {
        for (const [submit, wasDisabled] of disabled) submit.disabled = wasDisabled;
        disabled.clear();
        textarea.removeAttribute('aria-busy');
        message(errorText || 'Imagen insertada. Puede guardar el artículo.', Boolean(errorText));
      }
    }

    function replace(start, end, value) {
      const selection = [textarea.selectionStart, textarea.selectionEnd, textarea.selectionDirection];
      const scroll = textarea.scrollTop;
      const delta = value.length - (end - start);
      // Keep the user's current selection over the same text when an earlier upload completes.
      const move = (position) => position < start ? position : position >= end ? position + delta : start + value.length;
      textarea.setRangeText(value, start, end, 'preserve');
      textarea.setSelectionRange(move(selection[0]), move(selection[1]), selection[2]);
      textarea.scrollTop = scroll;
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    }

    const allowedTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'video/mp4'];
    // Some clipboard files have no MIME type. The server still checks their actual bytes.
    const knownFile = file => (!file.type || file.type === 'application/octet-stream') && /\.(png|jpe?g|webp|gif|mp4)$/i.test(file.name || '');
    const videoFile = file => file.type === 'video/mp4' || /\.mp4$/i.test(file.name || '');
    const imageFile = file => file && (file.type.startsWith('image/') || knownFile(file));

    async function upload(file, marker) {
      try {
        if (videoFile(file) && file.size > 200 * 1024 * 1024) throw new Error('Use un video MP4 de hasta 200 MiB.');
        if (!(allowedTypes.includes(file.type) || knownFile(file)) || !videoFile(file) && file.size > 10 * 1024 * 1024) {
          throw new Error('Use PNG, JPEG, WebP o GIF de hasta 10 MiB.');
        }
        const result = await window.athenaUploadFile(textarea, file, 'Vuelva a insertar la imagen.');
        if (!/^\/article-images\/[0-9a-f-]{36}\/$/.test(result.url || '')) throw new Error('La dirección de la imagen no es válida. Intente de nuevo.');
        const position = textarea.value.indexOf(marker);
        // An HTML article gets an <img> tag; the format switch is read when the upload finishes. A video is raw HTML in both.
        const html = form.elements.namedItem('format')?.value === 'html';
        const snippet = result.content_type === 'video/mp4' ? `<video src="${result.url}" controls preload="metadata"></video>`
          : html ? `<img src="${result.url}" alt="Imagen">` : `![Imagen](${result.url})`;
        if (position >= 0) replace(position, position + marker.length, snippet);
      } catch (error) {
        const position = textarea.value.indexOf(marker);
        if (position >= 0) replace(position, position + marker.length, '');
        errorText += `${errorText ? ' ' : ''}${file.name || 'Imagen'}: ${error.message || 'No se pudo subir la imagen.'} Su texto se conservó.`;
      } finally {
        pending -= 1;
        update();
      }
    }

    async function drain() {
      if (uploading) return;
      uploading = true;
      try {
        while (queue.length) {
          const job = queue.shift();
          await upload(job.file, job.marker);
        }
      } finally {
        uploading = false;
      }
    }

    function insert(files) {
      if (!files.length) return;
      if (!pending) errorText = '';
      const jobs = files.map(file => ({ file, marker: `<!-- athena-image-upload:${crypto.randomUUID()} -->` }));
      const start = textarea.selectionStart;
      // Images are inserted before selected text, so upload failure cannot remove the user's text.
      replace(start, start, jobs.map(job => job.marker).join('\n'));
      pending += jobs.length;
      update();
      queue.push(...jobs);
      drain();
    }

    textarea.addEventListener('paste', event => {
      const clipboard = event.clipboardData;
      let images = Array.from(clipboard?.files || []).filter(imageFile);
      if (!images.length) images = Array.from(clipboard?.items || [])
        .filter(item => item.kind === 'file').map(item => item.getAsFile()).filter(imageFile);
      if (!images.length) return;
      event.preventDefault();
      insert(images);
    });
    button.addEventListener('click', () => picker.click());
    picker.addEventListener('change', () => {
      const files = Array.from(picker.files || []);
      picker.value = '';
      textarea.focus();
      insert(files);
    });
    form.addEventListener('submit', event => {
      if (pending || textarea.value.includes('<!-- athena-image-upload:')) {
        event.preventDefault();
        event.stopImmediatePropagation();
        message(pending ? 'Espere a que termine la subida antes de guardar.' : 'Quite el marcador de imagen incompleto antes de guardar.', true);
      }
    }, true);
    window.addEventListener('beforeunload', event => {
      if (pending) { event.preventDefault(); event.returnValue = ''; }
    });
    return { insert };
  }

  document.addEventListener('DOMContentLoaded', () => {
    const textarea = document.querySelector('#id_body[data-image-upload-url]');
    if (textarea) attachArticleImages(textarea);
  });
})();
