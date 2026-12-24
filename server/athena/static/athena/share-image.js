/* The article's share image: upload through the article image endpoint, keep its id in the hidden field. */
(function () {
  const MIN_WIDTH = 600;
  const MIN_HEIGHT = 315;
  const MAX_BYTES = 5 * 1000 * 1000;
  const TYPES = ['image/png', 'image/jpeg'];

  function attachShareImage(box) {
    const input = box.querySelector('input[type="hidden"]');
    const body = document.querySelector('#id_body[data-image-upload-url]');
    const form = input && input.form;
    if (!input || !body || !form) return;
    if (!box.querySelector('.share-image-preview')) {
      input.insertAdjacentHTML('afterend', '<img class="share-image-preview" alt="Imagen para compartir">');
    }
    const preview = box.querySelector('.share-image-preview');
    const tools = document.createElement('div');
    tools.className = 'share-image-tools';
    tools.innerHTML = '<button type="button" class="btn" data-variant="outline"></button>'
      + '<button type="button" class="btn" data-variant="outline">Quitar imagen</button>'
      + `<input type="file" accept="${TYPES.join(',')}" hidden>`
      + '<span class="share-image-status" role="status" aria-live="polite"></span>';
    const [choose, remove, picker, status] = tools.children;
    // The field label points at the hidden input; the button is the control it names.
    choose.id = input.id;
    input.removeAttribute('id');
    choose.setAttribute('aria-describedby', `${choose.id}_helptext`);
    box.append(tools);
    let uploading = false;

    function message(text, error = false) {
      status.textContent = text;
      status.classList.toggle('error-text', error);
    }
    function show() {
      choose.textContent = input.value ? 'Cambiar imagen' : 'Elegir imagen';
      remove.hidden = !input.value;
      preview.hidden = !input.value;
    }
    function set(id, url) {
      input.value = id;
      if (url) preview.src = url; else preview.removeAttribute('src');
      show();
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }

    async function upload(file) {
      if (!TYPES.includes(file.type) || file.size > MAX_BYTES) {
        throw new Error('Use una imagen PNG o JPEG de hasta 5 MB.');
      }
      const result = await window.athenaUploadFile(body, file, 'Intente de nuevo.');
      if (!/^[0-9a-f-]{36}$/.test(result.id || '') || !/^\/article-images\/[0-9a-f-]{36}\/$/.test(result.url || '')) {
        throw new Error('La respuesta del servidor no es válida. Intente de nuevo.');
      }
      if (!TYPES.includes(result.content_type) || result.size > MAX_BYTES) {
        throw new Error('Use una imagen PNG o JPEG de hasta 5 MB.');
      }
      if (result.width < MIN_WIDTH || result.height < MIN_HEIGHT) {
        throw new Error('La imagen es demasiado pequeña. Use al menos 600 × 315 píxeles (mejor 1200 × 630).');
      }
      return result;
    }

    choose.addEventListener('click', () => picker.click());
    picker.addEventListener('change', async () => {
      const file = picker.files && picker.files[0];
      picker.value = '';
      if (!file) return;
      uploading = true;
      choose.disabled = remove.disabled = true;
      message('Subiendo la imagen…');
      try {
        const result = await upload(file);
        set(result.id, result.url);
        message('Imagen lista. Guarde el artículo para usarla en el enlace.');
      } catch (error) {
        message(error.message, true);  // The field keeps its previous value.
      } finally {
        uploading = false;
        choose.disabled = remove.disabled = false;
        choose.focus();
      }
    });
    remove.addEventListener('click', () => {
      set('', '');
      message('Se quitará al guardar. El enlace dejará de mostrar la vista previa.');
      choose.focus();
    });
    form.addEventListener('submit', event => {
      if (!uploading) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      message('Espere a que termine la subida antes de guardar.', true);
    }, true);
    show();
  }

  function attachCopy(button) {
    const field = document.getElementById('share-link-url');
    const status = button.parentElement.querySelector('.share-link-status');
    if (!field || !navigator.clipboard) return;  // Without the clipboard API the field stays selectable.
    button.hidden = false;
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(field.value);
        status.textContent = 'Enlace copiado.';
      } catch (_) {
        field.select();
        status.textContent = 'No se pudo copiar. El enlace está seleccionado: cópielo con Ctrl+C.';
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-share-image]').forEach(attachShareImage);
    document.querySelectorAll('[data-copy-share-link]').forEach(attachCopy);
  });
})();
