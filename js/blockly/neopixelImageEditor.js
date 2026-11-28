/*
==========================================================
 PitSimulator -- js/blockly/neopixelImageEditor.js

 Bloque "dibujar imagen" para la categoría "NeoPixel (tamaño
 libre)" (ver blocks.js/generators.js, bloques "neopixel_image"/
 "neopixel_matrix_init") -- portado de AppBlock3
 (static/display_image_blocks.js), MISMO esquema de mutación
 (w/h/data en hex, formato RGB565 little-endian) para que un
 .xml armado en AppBlock3 se pueda abrir tal cual acá.

 Lo que NO se portó: la "ventana Herramientas" de AppBlock3 (un
 iframe con una página HTML aparte + postMessage) -- esa
 infraestructura no existe en PitSimulator. En su lugar, tocar la
 miniatura del bloque abre un modal propio (ver NeopixelImageEditor
 de acá abajo), pero el bloque/mutación/generador de Python quedan
 IDÉNTICOS a los de AppBlock3.
==========================================================
*/

(function () {

  //--------------------------------------------------------
  // RGB565 <-> RGB888 -- MISMA conversión que neopixel_pixel/
  // neopixel_fill (generators.js, función rgb565 generada en
  // Python) y que np.py/NeoMatrix.show() en el lado MicroPython:
  // 5 bits rojo, 6 verde, 5 azul, guardado little-endian (byte
  // bajo primero) -- 2 bytes por píxel.
  //--------------------------------------------------------

  function rgb565FromRgb(r, g, b) {
    const r5 = (r >> 3) & 0x1f;
    const g6 = (g >> 2) & 0x3f;
    const b5 = (b >> 3) & 0x1f;
    return (r5 << 11) | (g6 << 5) | b5;
  }

  function rgbFromRgb565(c) {
    const r5 = (c >> 11) & 0x1f;
    const g6 = (c >> 5) & 0x3f;
    const b5 = c & 0x1f;
    return {
      r: Math.round((r5 * 255) / 31),
      g: Math.round((g6 * 255) / 63),
      b: Math.round((b5 * 255) / 31),
    };
  }

  function hexToRgb(hex) {
    const clean = (hex || "#000000").replace("#", "");
    return {
      r: parseInt(clean.substring(0, 2), 16) || 0,
      g: parseInt(clean.substring(2, 4), 16) || 0,
      b: parseInt(clean.substring(4, 6), 16) || 0,
    };
  }

  function rgbToHex(r, g, b) {
    const toHex = (n) => n.toString(16).padStart(2, "0");
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  }

  // Redondea un color a lo que REALMENTE se puede guardar en RGB565 --
  // así lo que se ve mientras se dibuja es exactamente lo que va a
  // quedar guardado (sin sorpresas al guardar).
  function quantizeHex(hex) {
    const { r, g, b } = hexToRgb(hex);
    return rgbToHex(...Object.values(rgbFromRgb565(rgb565FromRgb(r, g, b))));
  }

  //--------------------------------------------------------
  // hex (string, 2 bytes por píxel) <-> array de colores "#rrggbb"
  //--------------------------------------------------------

  function decodeImageData(w, h, hex) {
    const n = w * h;
    const clean = String(hex || "").toLowerCase();
    const byte = (i) => parseInt(clean.substr(i * 2, 2), 16) || 0;
    const pixels = new Array(n);
    for (let i = 0; i < n; i++) {
      const c = byte(i * 2) | (byte(i * 2 + 1) << 8);
      const { r, g, b } = rgbFromRgb565(c);
      pixels[i] = rgbToHex(r, g, b);
    }
    return pixels;
  }

  function encodeImageData(pixels) {
    let hex = "";
    for (const hexColor of pixels) {
      const { r, g, b } = hexToRgb(hexColor);
      const c = rgb565FromRgb(r, g, b);
      const lo = c & 0xff;
      const hi = (c >> 8) & 0xff;
      hex += lo.toString(16).padStart(2, "0") + hi.toString(16).padStart(2, "0");
    }
    return hex;
  }

  //--------------------------------------------------------
  // Miniatura (usada tanto por el campo del bloque como por la
  // vista previa grande del modal) -- dibuja los píxeles en un
  // <canvas> y devuelve su dataURL.
  //--------------------------------------------------------

  function renderDataUrl(w, h, pixels, cell) {
    const canvas = document.createElement("canvas");
    canvas.width = w * cell;
    canvas.height = h * cell;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const color = pixels[y * w + x];
        if (color && color !== "#000000") {
          ctx.fillStyle = color;
          ctx.fillRect(x * cell, y * cell, cell, cell);
        }
      }
    }
    return canvas.toDataURL();
  }

  //--------------------------------------------------------
  // Mixin del bloque (igual API que makeImageBlockMixin() de
  // AppBlock3: imgW_/imgH_/imgData_, mutationToDom/domToMutation,
  // setImage_) -- lo que cambia es updateThumb_(), que acá abre nuestro
  // modal en vez de window.ToolsPanel.edit().
  //--------------------------------------------------------

  const DEFAULT_SIZE = 8;

  const NeopixelImageMixin = {

    imgW_: DEFAULT_SIZE,
    imgH_: DEFAULT_SIZE,
    imgData_: "",

    mutationToDom: function () {
      const m = Blockly.utils.xml.createElement("mutation");
      m.setAttribute("w", this.imgW_);
      m.setAttribute("h", this.imgH_);
      m.setAttribute("data", this.imgData_);
      return m;
    },

    domToMutation: function (xml) {
      this.setImage_(
        parseInt(xml.getAttribute("w"), 10),
        parseInt(xml.getAttribute("h"), 10),
        xml.getAttribute("data") || ""
      );
    },

    setImage_: function (w, h, hex) {
      this.imgW_ = Math.max(1, Math.min(128, w || DEFAULT_SIZE));
      this.imgH_ = Math.max(1, Math.min(128, h || DEFAULT_SIZE));
      const len = this.imgW_ * this.imgH_ * 4; // 2 bytes/píxel, 2 nibbles/byte
      const clean = String(hex).toLowerCase().replace(/[^0-9a-f]/g, "");
      this.imgData_ = clean.slice(0, len).padEnd(len, "0");
      this.updateThumb_();
    },

    updateThumb_: function () {
      const pixels = decodeImageData(this.imgW_, this.imgH_, this.imgData_);
      const scale = Math.min(96 / this.imgW_, 48 / this.imgH_, 8);
      const cell = Math.max(1, scale);
      const block = this;

      const field = new Blockly.FieldImage(
        renderDataUrl(this.imgW_, this.imgH_, pixels, Math.max(1, Math.round(cell))),
        Math.max(8, Math.round(this.imgW_ * cell)),
        Math.max(8, Math.round(this.imgH_ * cell)),
        `dibujo ${this.imgW_}×${this.imgH_}`,
        function () {
          if (!block.isInFlyout) window.NeopixelImageEditor.open(block);
        }
      );

      if (this.getInput("PIC")) this.removeInput("PIC");
      this.appendDummyInput("PIC")
        .appendField(field, "THUMB")
        .appendField(`${this.imgW_}×${this.imgH_}`);
    },

  };

  Blockly.Extensions.registerMutator("neopixel_image_ext", NeopixelImageMixin, function () {
    this.setImage_(DEFAULT_SIZE, DEFAULT_SIZE, "");
  });

  //--------------------------------------------------------
  // Modal de edición -- un singleton reusado por cualquier bloque
  // "neopixel_image" del workspace (se reconstruye su contenido cada
  // vez que se abre, según el bloque que se esté editando).
  //--------------------------------------------------------

  const PALETTE = [
    "#ff0000", "#00cc44", "#1a6fff", "#ffcc00",
    "#ffffff", "#ff6600", "#ff00ff", "#00e5ff",
  ];

  let overlay = null;
  let canvas = null;
  let ctx = null;
  let widthInput = null;
  let heightInput = null;
  let customPicker = null;
  let currentBlock = null;
  let pixels = [];
  let gridW = DEFAULT_SIZE;
  let gridH = DEFAULT_SIZE;
  let activeColor = "#ff0000";
  let painting = false;
  let eraseMode = false;

  const CELL_MAX_PX = 24;
  const CANVAS_BUDGET_PX = 480; // tamaño máximo del lienzo en pantalla

  function cellSizePx() {
    return Math.max(4, Math.min(CELL_MAX_PX, Math.floor(CANVAS_BUDGET_PX / Math.max(gridW, gridH))));
  }

  function buildOverlay() {

    overlay = document.createElement("div");
    overlay.id = "neopixelImageEditorOverlay";
    // BUG REAL reportado en vivo ("doy clic en Guardar/Cancelar y no
    // hace nada"): acá el "display: flex" quedaba FIJO en el estilo
    // inline -- un estilo inline le gana SIEMPRE a la regla por
    // defecto "[hidden] { display:none }" del navegador, asi que poner
    // overlay.hidden = true en close() NUNCA ocultaba nada de verdad
    // (confirmado en vivo: getComputedStyle().display seguia en
    // "flex" después de cerrar). El modal quedaba tapando toda la
    // pantalla para siempre, así que cualquier clic de ahí en más
    // parecía "no hacer nada". display/alineación ahora se controlan
    // a mano en open()/close(), nunca quedan fijos en el estilo base.
    overlay.style.cssText = `
      position: fixed; inset: 0; z-index: 10000;
      background: rgba(0,0,0,0.6);
      align-items: center; justify-content: center;
      display: none;
    `;

    const dialog = document.createElement("div");
    dialog.style.cssText = `
      background: #1e1f22; border: 1px solid #333; border-radius: 10px;
      padding: 16px; max-width: 92vw; max-height: 92vh; overflow: auto;
      display: flex; flex-direction: column; gap: 12px; color: #eee;
      font-family: inherit;
    `;

    const title = document.createElement("h3");
    title.textContent = "🎨 Dibujar imagen para la matriz NeoPixel";
    title.style.cssText = "margin: 0; font-size: 16px;";
    dialog.appendChild(title);

    // ── Tamaño ──────────────────────────────────────────────
    const sizeRow = document.createElement("div");
    sizeRow.style.cssText = "display:flex; align-items:center; gap:10px; flex-wrap:wrap;";

    const makeSizeField = (labelText) => {
      const wrap = document.createElement("label");
      wrap.style.cssText = "display:flex; align-items:center; gap:6px; font-size:13px; color:#ccc;";
      const span = document.createElement("span");
      span.textContent = labelText;
      const input = document.createElement("input");
      input.type = "number";
      input.min = "1";
      input.max = "128";
      input.style.cssText = "width:64px; background:#111; color:#eee; border:1px solid #444; border-radius:4px; padding:4px;";
      wrap.appendChild(span);
      wrap.appendChild(input);
      return { wrap, input };
    };

    const wField = makeSizeField("Ancho");
    const hField = makeSizeField("Alto");
    widthInput = wField.input;
    heightInput = hField.input;

    const resizeBtn = document.createElement("button");
    resizeBtn.textContent = "Cambiar tamaño";
    resizeBtn.className = "property-flip-btn";
    resizeBtn.addEventListener("click", () => {
      const newW = Utils.clamp(parseInt(widthInput.value, 10) || gridW, 1, 128);
      const newH = Utils.clamp(parseInt(heightInput.value, 10) || gridH, 1, 128);
      resizeGrid(newW, newH);
    });

    sizeRow.appendChild(wField.wrap);
    sizeRow.appendChild(hField.wrap);
    sizeRow.appendChild(resizeBtn);
    dialog.appendChild(sizeRow);

    // ── Paleta ──────────────────────────────────────────────
    const paletteRow = document.createElement("div");
    paletteRow.className = "led-palette";
    paletteRow.style.cssText = "display:flex; gap:6px; flex-wrap:wrap; align-items:center;";

    PALETTE.forEach((color) => {
      const btn = document.createElement("button");
      btn.className = "led-swatch";
      btn.style.background = color;
      btn.title = color;
      btn.addEventListener("click", () => {
        activeColor = color;
        eraseMode = false;
        paletteRow.querySelectorAll(".led-swatch").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        eraserBtn.classList.remove("active");
      });
      paletteRow.appendChild(btn);
    });

    customPicker = document.createElement("input");
    customPicker.type = "color";
    customPicker.className = "led-swatch-custom";
    customPicker.title = "Color personalizado";
    customPicker.addEventListener("input", () => {
      activeColor = customPicker.value;
      eraseMode = false;
      paletteRow.querySelectorAll(".led-swatch").forEach((b) => b.classList.remove("active"));
      eraserBtn.classList.remove("active");
    });
    paletteRow.appendChild(customPicker);

    const eraserBtn = document.createElement("button");
    eraserBtn.textContent = "🧹 Borrar";
    eraserBtn.className = "property-flip-btn";
    eraserBtn.addEventListener("click", () => {
      eraseMode = true;
      paletteRow.querySelectorAll(".led-swatch").forEach((b) => b.classList.remove("active"));
      eraserBtn.classList.add("active");
    });
    paletteRow.appendChild(eraserBtn);

    const clearBtn = document.createElement("button");
    clearBtn.textContent = "Limpiar todo";
    clearBtn.className = "property-flip-btn";
    clearBtn.addEventListener("click", () => {
      pixels = pixels.map(() => "#000000");
      redraw();
    });
    paletteRow.appendChild(clearBtn);

    dialog.appendChild(paletteRow);

    // ── Lienzo ──────────────────────────────────────────────
    const canvasWrap = document.createElement("div");
    canvasWrap.style.cssText = "border:1px solid #444; background:#000; align-self:center; line-height:0;";
    canvas = document.createElement("canvas");
    canvas.style.cssText = "cursor: crosshair; image-rendering: pixelated;";
    canvasWrap.appendChild(canvas);
    dialog.appendChild(canvasWrap);
    ctx = canvas.getContext("2d");

    // BUG REAL reportado en vivo ("doy clic en Guardar/Cancelar y no
    // hace nada"): con canvas.setPointerCapture(), si el ultimo trazo
    // del dibujo termina arrastrando el mouse HASTA el boton Guardar/
    // Cancelar y soltando ahi mismo (un solo gesto, sin soltar antes
    // dentro del lienzo -- lo mas natural al terminar de dibujar), el
    // navegador manda el pointerup/click de ESE gesto al lienzo (que
    // tiene la captura), nunca al boton -- el clic se "pierde".
    // Reproducido con Playwright: mousedown en el lienzo -> arrastrar
    // hasta Guardar -> soltar ahi -> el modal NO se cierra. No hace
    // falta pointer capture acá: pointerleave (más abajo) ya corta el
    // dibujo en cuanto el cursor sale del lienzo, que es exactamente
    // el comportamiento que se quiere (no seguir pintando afuera).
    canvas.addEventListener("pointerdown", (e) => {
      painting = true;
      paintAt(e);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (painting) paintAt(e);
    });
    canvas.addEventListener("pointerup", () => { painting = false; });
    canvas.addEventListener("pointerleave", () => { painting = false; });

    // ── Botones ─────────────────────────────────────────────
    const btnRow = document.createElement("div");
    btnRow.style.cssText = "display:flex; justify-content:flex-end; gap:8px;";

    const cancelBtn = document.createElement("button");
    cancelBtn.textContent = "Cancelar";
    cancelBtn.className = "property-flip-btn";
    cancelBtn.addEventListener("click", close);

    const saveBtn = document.createElement("button");
    saveBtn.textContent = "Guardar";
    saveBtn.className = "property-flip-btn active";
    saveBtn.addEventListener("click", save);

    btnRow.appendChild(cancelBtn);
    btnRow.appendChild(saveBtn);
    dialog.appendChild(btnRow);

    overlay.appendChild(dialog);
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && overlay && !overlay.hidden) close();
    });

    document.body.appendChild(overlay);

  }

  function paintAt(e) {
    const rect = canvas.getBoundingClientRect();
    const cell = cellSizePx();
    const x = Math.floor((e.clientX - rect.left) / cell);
    const y = Math.floor((e.clientY - rect.top) / cell);
    if (x < 0 || y < 0 || x >= gridW || y >= gridH) return;
    const color = eraseMode ? "#000000" : quantizeHex(activeColor);
    const i = y * gridW + x;
    if (pixels[i] === color) return;
    pixels[i] = color;
    drawCell(x, y, color);
  }

  function drawCell(x, y, color) {
    const cell = cellSizePx();
    ctx.fillStyle = color === "#000000" ? "#000" : color;
    ctx.fillRect(x * cell, y * cell, cell, cell);
    if (cell >= 8) {
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.strokeRect(x * cell + 0.5, y * cell + 0.5, cell - 1, cell - 1);
    }
  }

  function redraw() {
    const cell = cellSizePx();
    canvas.width = gridW * cell;
    canvas.height = gridH * cell;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (let y = 0; y < gridH; y++) {
      for (let x = 0; x < gridW; x++) {
        const color = pixels[y * gridW + x];
        if (color && color !== "#000000") drawCell(x, y, color);
      }
    }
  }

  // Redimensiona conservando lo dibujado dentro del área que se
  // superpone (esquina superior izquierda) -- el resto queda negro,
  // igual criterio que cualquier editor de bitmaps al agrandar/achicar.
  function resizeGrid(newW, newH) {
    const next = new Array(newW * newH).fill("#000000");
    for (let y = 0; y < Math.min(gridH, newH); y++) {
      for (let x = 0; x < Math.min(gridW, newW); x++) {
        next[y * newW + x] = pixels[y * gridW + x];
      }
    }
    gridW = newW;
    gridH = newH;
    pixels = next;
    widthInput.value = gridW;
    heightInput.value = gridH;
    redraw();
  }

  function open(block) {
    if (!overlay) buildOverlay();

    currentBlock = block;
    gridW = block.imgW_ || DEFAULT_SIZE;
    gridH = block.imgH_ || DEFAULT_SIZE;
    pixels = decodeImageData(gridW, gridH, block.imgData_ || "");
    widthInput.value = gridW;
    heightInput.value = gridH;
    customPicker.value = activeColor;

    redraw();
    overlay.hidden = false;
    overlay.style.display = "flex";
  }

  function close() {
    if (overlay) {
      overlay.hidden = true;
      overlay.style.display = "none";
    }
    currentBlock = null;
  }

  function save() {
    if (!currentBlock) { close(); return; }

    const before = Blockly.Xml.domToText(currentBlock.mutationToDom());
    currentBlock.setImage_(gridW, gridH, encodeImageData(pixels));
    const after = Blockly.Xml.domToText(currentBlock.mutationToDom());

    // Avisarle al workspace que cambió (para que Ctrl+Z en el editor
    // de bloques también deshaga esto) -- mismo patrón que
    // tools-panel.js/updateBlock() en AppBlock3.
    Blockly.Events.fire(new Blockly.Events.BlockChange(currentBlock, "mutation", null, before, after));

    close();
  }

  window.NeopixelImageEditor = { open, close, renderDataUrl, decodeImageData, encodeImageData, quantizeHex };

})();
