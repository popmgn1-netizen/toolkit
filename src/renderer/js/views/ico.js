/**
 * Image → ICO workspace.
 * Handles multi-file import, interactive cropping, fit/fill/center rendering,
 * multi-resolution previews, ICO/PNG export and batch conversion.
 */
import { api, errorMessage } from '../api.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import {
  h, clear, pageHeader, badge, notify, toast, confirmDialog, openModal, progress,
  formatBytes, stripExt, basename, joinPath, debounce, iconButton, emptyState, bindDropzone,
} from '../ui.js';
import { state, updateSettings, refreshHistoryStats, on } from '../state.js';
import {
  createSource, renderPreviews, buildIcoForSource, buildPngSet, normalizeCrop,
} from '../lib/image-pipeline.js';
import { STANDARD_SIZES, inspectIco } from '../lib/ico-encoder.js';

const ACCEPT = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.svg', '.tif', '.tiff', '.avif'];
const MODES = [
  { id: 'fit', label: t('Fit'), iconName: 'fit', hint: t('Contain the whole image with optional padding') },
  { id: 'fill', label: t('Fill'), iconName: 'maximize', hint: t('Cover the icon and crop overflow') },
  { id: 'center', label: t('Center'), iconName: 'move', hint: t('Place the image at 1:1 and crop around it') },
];
const ALIGNMENTS = [
  { id: 'center', label: t('Center') },
  { id: 'top', label: t('Top') },
  { id: 'bottom', label: t('Bottom') },
  { id: 'left', label: t('Left') },
  { id: 'right', label: t('Right') },
  { id: 'top-left', label: t('Top left') },
  { id: 'top-right', label: t('Top right') },
  { id: 'bottom-left', label: t('Bottom left') },
  { id: 'bottom-right', label: t('Bottom right') },
];

let mounted = false;
let unsubs = [];
let seq = 0;
let sources = [];
let activeId = null;
let sizes = new Set();
let mode = 'fit';
let align = 'center';
let padding = 0;
let transparent = true;
let bgColor = '#0b1219';
let pattern = '{name}';
let outputDir = '';
let cropEditing = false;
let icoBytes = null;
let previewToken = 0;
let addInFlight = false;
let cancelCropDrag = null;

let dom = {};
let schedulePreview = () => {};

export default {
  async mount(root, ctx) {
    mounted = true;
    unsubs = [];
    sources = [];
    activeId = null;
    cropEditing = false;
    icoBytes = null;
    const settings = state.settings || await api.settings.get();
    sizes = new Set((settings.icoSizes?.length ? settings.icoSizes : STANDARD_SIZES).filter((n) => n >= 1 && n <= 256));
    pattern = settings.icoNamePattern || '{name}';
    outputDir = settings.outputDirectory || '';
    mode = 'fit';
    align = 'center';
    transparent = true;

    schedulePreview = debounce(() => { regenerate().catch(() => {}); }, 160);

    const page = h('div', { className: 'page' });
    root.append(page);

    page.append(pageHeader({
      eyebrow: t('Assets'),
      title: t('Image → ICO'),
      subtitle: t('Turn artwork into Windows icons with precise cropping, fit modes and multi-resolution export.'),
      actions: [
        h('button', { className: 'btn btn-secondary', onClick: clearAll }, h('span', { html: icon('trash', 15) }), t('Clear all')),
        h('button', { className: 'btn btn-primary', onClick: pickImages }, h('span', { html: icon('plus', 16) }), t('Add images')),
      ],
    }));

    const layout = h('div', { className: 'ico-layout' });
    page.append(layout);
    dom.layout = layout;

    layout.append(buildSourcesPanel(), buildStagePanel(), buildSettingsPanel());

    unsubs.push(bindDropzone(layout, {
      acceptExtensions: ACCEPT,
      onPaths: (paths) => addPaths(paths),
    }));

    unsubs.push(on('quick-action', (action) => {
      if (action === 'add-images') pickImages();
    }));

    renderSources();
    renderStage();
    renderSizeChips();
    syncControls();
    renderPreviewEmpty();
    mounted = true;
  },

  unmount() {
    mounted = false;
    cancelCropDrag?.();
    unsubs.forEach((fn) => { try { fn(); } catch {} });
    unsubs = [];
    schedulePreview.cancel?.();
    previewToken += 1;
    progress.hide();
  },
};

/* ------------------------------------------------------------------ panels */

function buildSourcesPanel() {
  const panel = h('aside', { className: 'panel ico-sources' });
  panel.append(
    h('div', { className: 'panel-header' },
      h('div', { className: 'panel-title' }, h('span', { html: icon('layers', 14) }), t('Sources'),
        h('span', { className: 'badge neutral', id: 'source-count', text: '0' }),
      ),
      iconButton('plus', t('Add images'), pickImages),
    ),
  );
  dom.sourceList = h('div', { className: 'source-list' });
  panel.append(
    h('div', { className: 'panel-body flush source-panel-body' }, dom.sourceList),
    h('div', { className: 'add-source-row' },
      h('button', { className: 'add-source-btn', onClick: pickImages }, h('span', { html: icon('upload', 14) }), t('Drop or add images')),
    ),
    h('p', { className: 'sources-tip', text: t('Batch mode converts every image with the same resolution set. Source files are never modified.') }),
  );
  return panel;
}

function buildStagePanel() {
  const modeGroup = h('div', { className: 'segmented' });
  dom.modeButtons = new Map();
  MODES.forEach((item) => {
    const button = h('button', {
      attrs: { type: 'button', title: t(item.hint) },
      onClick: () => {
        mode = item.id;
        syncControls();
        renderStage();
        schedulePreview();
      },
    }, h('span', { html: icon(item.iconName, 13) }), t(item.label));
    dom.modeButtons.set(item.id, button);
    modeGroup.append(button);
  });

  dom.cropButton = h('button', {
    className: 'btn btn-sm btn-ghost',
    attrs: { title: t('Crop the source image') },
    onClick: toggleCrop,
  }, h('span', { html: icon('crop', 14) }), t('Crop'));

  dom.resetCropButton = h('button', {
    className: 'btn btn-sm btn-ghost',
    attrs: { title: t('Reset crop to the full image') },
    onClick: resetCrop,
  }, h('span', { html: icon('undo', 14) }), t('Reset'));

  const panel = h('section', { className: 'panel stage-panel' });
  panel.append(
    h('div', { className: 'panel-header' },
      h('div', { className: 'panel-title' }, h('span', { html: icon('eye', 14) }), t('Preview')),
      h('div', { className: 'row', style: { gap: '6px' } }, modeGroup, dom.cropButton, dom.resetCropButton),
    ),
  );

  dom.stage = h('div', { className: 'canvas-stage checker' });
  dom.previewStrip = h('div', { className: 'preview-strip' });
  dom.previewTotal = h('span', { className: 'preview-total', text: '—' });
  dom.previewSection = h('div', { className: 'preview-section' },
    h('div', { className: 'preview-section-head' },
      h('span', { className: 'preview-section-title', text: t('Generated resolutions') }),
      dom.previewTotal,
    ),
    dom.previewStrip,
  );
  panel.append(h('div', { className: 'panel-body flush stage-panel-body' }, dom.stage, dom.previewSection));
  return panel;
}

function buildSettingsPanel() {
  dom.sizeChips = h('div', { className: 'chip-row' });
  dom.customSizeInput = h('input', {
    className: 'input',
    type: 'number',
    attrs: { min: '1', max: '256', placeholder: t('Custom size (1–256)'), 'aria-label': t('Custom icon size') },
    onKeydown: (event) => { if (event.key === 'Enter') { event.preventDefault(); addCustomSize(); } },
  });
  const addSizeBtn = iconButton('plus', t('Add custom size'), addCustomSize, 'icon-button');
  const customForm = h('div', { className: 'custom-size-form' }, dom.customSizeInput, addSizeBtn);

  dom.paddingInput = h('input', {
    type: 'range', min: '0', max: '24', step: '1', value: String(padding),
    onInput: (event) => {
      padding = Number(event.target.value);
      updateRangeFill(event.target);
      dom.paddingValue.textContent = `${padding}%`;
      schedulePreview();
    },
  });
  dom.paddingValue = h('span', { className: 'slider-value', text: '0%' });
  dom.paddingRow = h('div', { className: 'slider-row' }, dom.paddingInput, dom.paddingValue);

  dom.alignSelect = h('select', { className: 'select' },
    ...ALIGNMENTS.map((a) => h('option', { value: a.id, text: t(a.label) })),
  );
  dom.alignSelect.addEventListener('change', () => {
    align = dom.alignSelect.value;
    schedulePreview();
  });

  dom.transparentSwatch = h('button', {
    className: 'bg-swatch transparent selected',
    attrs: { type: 'button', title: t('Transparent background') },
    onClick: () => {
      transparent = true;
      syncBackgroundControls();
      schedulePreview();
    },
  });
  dom.colorSwatch = h('input', {
    type: 'color',
    value: bgColor,
    attrs: { title: t('Background color') },
    onInput: (event) => {
      bgColor = event.target.value;
      transparent = false;
      dom.colorSwatch.style.background = bgColor;
      syncBackgroundControls();
      schedulePreview();
    },
  });
  dom.bgRow = h('div', { className: 'bg-row' }, dom.transparentSwatch, dom.colorSwatch,
    h('span', { className: 'tiny muted', text: t('Transparent or solid fill') }));

  dom.patternInput = h('input', {
    className: 'input mono',
    value: pattern,
    attrs: { placeholder: '{name}', 'aria-label': t('ICO file name pattern'), spellcheck: 'false' },
    onInput: () => {
      pattern = dom.patternInput.value;
      updateNameExample();
      persistSettings({ icoNamePattern: pattern });
    },
  });
  dom.nameExample = h('p', { className: 'field-hint' });

  dom.outputInput = h('input', {
    className: 'input mono',
    value: outputDir,
    attrs: { 'aria-label': t('Output folder'), spellcheck: 'false' },
    onChange: () => {
      outputDir = dom.outputInput.value.trim();
      persistSettings({ outputDirectory: outputDir });
    },
  });
  const browseBtn = h('button', {
    className: 'input-group-addon clickable',
    attrs: { type: 'button', title: t('Choose output folder') },
    html: icon('folder', 14),
    onClick: chooseOutputDir,
  });
  dom.outputGroup = h('div', { className: 'input-group' }, dom.outputInput, browseBtn);

  dom.exportActiveBtn = h('button', { className: 'btn btn-primary', onClick: exportActive },
    h('span', { html: icon('download', 15) }), t('Export ICO'));
  dom.exportAllBtn = h('button', { className: 'btn btn-secondary', onClick: exportAll },
    h('span', { html: icon('layers', 15) }), t('Convert all'));
  dom.exportPngBtn = h('button', { className: 'btn btn-ghost', onClick: exportPngs },
    h('span', { html: icon('file-image', 15) }), t('Export PNG previews'));
  dom.exportResult = h('div');

  const panel = h('aside', { className: 'panel ico-settings' });
  panel.append(
    h('div', { className: 'panel-header' },
      h('div', { className: 'panel-title' }, h('span', { html: icon('sliders', 14) }), t('Output')),
      h('button', {
        className: 'btn btn-sm btn-ghost',
        onClick: resetOptions,
        attrs: { title: t('Reset fit, background and padding options') },
      }, t('Reset options')),
    ),
    h('div', { className: 'panel-body' },
      h('div', { className: 'ico-option-block' },
        h('div', { className: 'section-heading', text: t('Icon sizes') }),
        dom.sizeChips,
        customForm,
        h('p', { className: 'field-hint', text: t('Windows standard sizes are pre-selected. Custom sizes support 1–256 px; 256 px is stored as PNG for crisp large icons.') }),
      ),
      h('div', { className: 'ico-option-block' },
        h('div', { className: 'section-heading', text: t('Framing') }),
        h('div', { className: 'field' },
          h('label', { className: 'field-label', text: t('Alignment') }),
          h('div', { className: 'select-wrap' }, dom.alignSelect),
        ),
        h('div', { className: 'field' },
          h('label', { className: 'field-label' }, h('span', { text: t('Padding') }), dom.paddingValue),
          dom.paddingRow,
          h('p', { className: 'field-hint', text: t('Padding applies to Fit mode only.') }),
        ),
        h('div', { className: 'field' },
          h('label', { className: 'field-label', text: t('Background') }),
          dom.bgRow,
        ),
      ),
      h('div', { className: 'ico-option-block' },
        h('div', { className: 'section-heading', text: t('Naming & destination') }),
        h('div', { className: 'field' },
          h('label', { className: 'field-label' }, h('span', { text: t('File name pattern') }), h('span', { className: 'tiny muted', text: '{name} · {date}' })),
          dom.patternInput,
          dom.nameExample,
        ),
        h('div', { className: 'field' },
          h('label', { className: 'field-label', text: t('Output folder') }),
          dom.outputGroup,
        ),
      ),
      h('div', { className: 'ico-option-block' },
        h('div', { className: 'section-heading', text: t('Export') }),
        h('div', { className: 'action-stack' },
          dom.exportActiveBtn,
          h('div', { className: 'action-row' }, dom.exportAllBtn, dom.exportPngBtn),
          h('p', { className: 'export-note' }, h('span', { html: icon('shield-check', 11) }), t('Toolkit never overwrites silently. Existing files are reported before writing.')),
          dom.exportResult,
        ),
      ),
    ),
  );
  return panel;
}

/* --------------------------------------------------------------- rendering */

function renderSources() {
  if (!dom.sourceList) return;
  clear(dom.sourceList);
  const countBadge = document.getElementById('source-count');
  if (countBadge) countBadge.textContent = String(sources.length);

  if (!sources.length) {
    dom.sourceList.append(h('div', { className: 'empty-state', style: { padding: '26px 14px' } },
      h('span', { className: 'empty-icon', html: icon('image', 20) }),
      h('div', { className: 'empty-title', text: t('No images yet') }),
      h('p', { className: 'empty-text', text: t('Add PNG, JPEG, WebP, BMP, GIF, SVG, TIFF or AVIF files.') }),
    ));
    return;
  }

  sources.forEach((src) => {
    const item = h('div', {
      className: `source-item ${src.id === activeId ? 'active' : ''}`.trim(),
      onClick: () => selectSource(src.id),
      attrs: { title: src.error ? src.error : src.path },
    },
    h('div', { className: `source-thumb checker` },
      src.thumbnail
        ? h('img', { src: src.thumbnail, alt: '' })
        : h('span', { html: icon(src.status === 'error' ? 'alert' : 'image', 15), style: { color: 'var(--muted-2)' } }),
    ),
    h('div', { className: 'source-info' },
      h('div', { className: 'source-name', text: src.name }),
      h('div', { className: 'source-meta' },
        h('span', { className: `source-status-dot ${src.status}`.trim() }),
        h('span', {
          text: src.status === 'error'
            ? t('Could not load')
            : src.source
              ? `${src.source.originalWidth}×${src.source.originalHeight}`
              : t('Ready'),
        }),
      ),
    ),
    iconButton('x', t('Remove image'), (event) => {
      event.stopPropagation();
      removeSource(src.id);
    }, 'icon-button source-remove'),
    );
    dom.sourceList.append(item);
  });
}

function renderStage() {
  if (!dom.stage) return;
  clear(dom.stage);
  const src = activeSource();
  if (!src) {
    const drop = h('div', {
      className: 'dropzone',
      style: { maxWidth: '560px', width: '100%' },
      onClick: pickImages,
    },
    h('span', { className: 'dropzone-icon', html: icon('upload', 22) }),
    h('div', { className: 'dropzone-title', text: t('Drop images anywhere in this workspace') }),
    h('p', { className: 'dropzone-hint', text: t('A single source produces one multi-resolution ICO. Add several images to batch-convert them with identical settings.') }),
    h('div', { className: 'dropzone-actions' },
      h('button', { className: 'btn btn-primary btn-sm', onClick: (e) => { e.stopPropagation(); pickImages(); } }, t('Choose files')),
    ),
    h('div', { className: 'dropzone-formats' },
      ...['PNG', 'JPG', 'WEBP', 'BMP', 'GIF', 'SVG', 'TIFF', 'AVIF'].map((f) => h('span', { className: 'format-pill', text: f })),
    ),
    );
    dom.stage.append(drop);
    dom.previewSection?.classList.add('hidden');
    updateStageToolbar();
    return;
  }

  dom.previewSection?.classList.remove('hidden');

  if (src.status === 'error' || !src.source) {
    dom.stage.append(h('div', { className: 'stage-empty' },
      h('span', { className: 'empty-icon', html: icon('alert', 20) }),
      h('div', { className: 'empty-title', text: t('This image could not be loaded') }),
      h('p', { className: 'empty-text', text: src.error || t('The file may be corrupt or use an unsupported codec.') }),
      h('div', { className: 'empty-actions' },
        h('button', { className: 'btn btn-secondary btn-sm', onClick: pickImages, text: t('Choose another image') }),
      ),
    ));
    updateStageToolbar();
    return;
  }

  const display = document.createElement('canvas');
  const scale = Math.min(1, 900 / Math.max(src.source.width, src.source.height));
  display.width = Math.max(1, Math.round(src.source.width * scale));
  display.height = Math.max(1, Math.round(src.source.height * scale));
  const dctx = display.getContext('2d');
  dctx.imageSmoothingEnabled = true;
  dctx.imageSmoothingQuality = 'high';
  dctx.drawImage(src.source.canvas, 0, 0, display.width, display.height);
  display.className = 'preview-canvas';

  const holder = h('div', { className: `canvas-holder ${cropEditing ? 'crop-mode' : ''}`.trim() }, display);
  const crop = normalizeCrop(src.crop);
  const percentWidth = Math.round(crop.w * 100);
  const percentHeight = Math.round(crop.h * 100);
  const badgeText = cropEditing
    ? t('Crop {width} × {height} px', {
      width: Math.max(1, Math.round(crop.w * src.source.originalWidth)),
      height: Math.max(1, Math.round(crop.h * src.source.originalHeight)),
    })
    : t('Source {width} × {height} px', {
      width: src.source.originalWidth,
      height: src.source.originalHeight,
    });

  if (cropEditing) holder.append(buildCropOverlay(src, crop));

  dom.stage.append(
    holder,
    h('span', { className: 'stage-badge', text: badgeText }),
    h('span', { className: 'stage-hint', text: cropEditing
      ? t('Drag corners to resize · drag inside to move')
      : t('{width}% × {height}% of source', { width: percentWidth, height: percentHeight }) }),
  );
  updateStageToolbar();
}

function buildCropOverlay(src, crop) {
  const overlay = h('div', { className: 'crop-overlay' });
  const rect = h('div', {
    className: 'crop-rect',
    style: {
      left: `${crop.x * 100}%`,
      top: `${crop.y * 100}%`,
      width: `${crop.w * 100}%`,
      height: `${crop.h * 100}%`,
    },
  });
  ['nw', 'ne', 'sw', 'se'].forEach((edge) => {
    rect.append(h('div', { className: `crop-handle ${edge}`, dataset: { handle: edge } }));
  });
  overlay.append(rect);

  let drag = null;
  const minSize = 0.04;

  const point = (event) => {
    const bounds = overlay.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width)),
      y: Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height)),
    };
  };

  const detach = () => {
    drag = null;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    if (cancelCropDrag === detach) cancelCropDrag = null;
  };

  const start = (event, type, handle = '') => {
    cancelCropDrag?.();
    event.preventDefault();
    event.stopPropagation();
    const p = point(event);
    drag = { type, handle, startX: p.x, startY: p.y, crop: { ...crop } };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end, { once: true });
    cancelCropDrag = detach;
  };

  const move = (event) => {
    if (!drag) return;
    const p = point(event);
    const dx = p.x - drag.startX;
    const dy = p.y - drag.startY;
    const c = drag.crop;
    let next;
    if (drag.type === 'move') {
      next = {
        ...c,
        x: Math.min(1 - c.w, Math.max(0, c.x + dx)),
        y: Math.min(1 - c.h, Math.max(0, c.y + dy)),
      };
    } else if (drag.type === 'new') {
      const x = Math.min(drag.startX, p.x);
      const y = Math.min(drag.startY, p.y);
      next = {
        x,
        y,
        w: Math.max(minSize, Math.abs(p.x - drag.startX)),
        h: Math.max(minSize, Math.abs(p.y - drag.startY)),
      };
      next.w = Math.min(next.w, 1 - next.x);
      next.h = Math.min(next.h, 1 - next.y);
    } else {
      const left = drag.handle.includes('w') ? Math.min(c.x + c.w - minSize, Math.max(0, c.x + dx)) : c.x;
      const top = drag.handle.includes('n') ? Math.min(c.y + c.h - minSize, Math.max(0, c.y + dy)) : c.y;
      const right = drag.handle.includes('e') ? Math.max(left + minSize, Math.min(1, c.x + c.w + dx)) : c.x + c.w;
      const bottom = drag.handle.includes('s') ? Math.max(top + minSize, Math.min(1, c.y + c.h + dy)) : c.y + c.h;
      next = { x: left, y: top, w: right - left, h: bottom - top };
    }
    src.crop = next;
    rect.style.left = `${next.x * 100}%`;
    rect.style.top = `${next.y * 100}%`;
    rect.style.width = `${next.w * 100}%`;
    rect.style.height = `${next.h * 100}%`;
    const badgeEl = dom.stage.querySelector('.stage-badge');
    if (badgeEl) {
      badgeEl.textContent = t('Crop {width} × {height} px', {
        width: Math.max(1, Math.round(next.w * src.source.originalWidth)),
        height: Math.max(1, Math.round(next.h * src.source.originalHeight)),
      });
    }
  };

  const end = () => {
    detach();
    if (mounted) schedulePreview();
  };

  rect.addEventListener('pointerdown', (event) => {
    const handle = event.target?.dataset?.handle;
    start(event, handle ? 'resize' : 'move', handle || '');
  });
  overlay.addEventListener('pointerdown', (event) => {
    if (event.target === overlay) start(event, 'new');
  });
  return overlay;
}

function renderPreviewEmpty() {
  if (!dom.previewStrip) return;
  clear(dom.previewStrip);
  dom.previewStrip.append(h('div', { className: 'empty-state', style: { padding: '14px', width: '100%' } },
    h('p', { className: 'empty-text', text: t('Add or select an image to generate resolution previews.') }),
  ));
  if (dom.previewTotal) dom.previewTotal.textContent = '—';
}

function renderPreviewTiles(previews) {
  if (!dom.previewStrip) return;
  clear(dom.previewStrip);
  let byteMap = new Map();
  if (icoBytes) {
    try {
      const info = inspectIco(icoBytes);
      byteMap = new Map(info.images.map((img) => [img.width, img.bytes]));
    } catch {}
  }
  previews.forEach((preview) => {
    const bytes = byteMap.get(preview.size);
    const tile = h('button', {
      className: `icon-tile ${preview.size <= 48 ? 'small' : ''}`.trim(),
      attrs: { type: 'button', title: t('Preview {size}×{size}', { size: preview.size }) },
      onClick: () => openPreviewModal(preview),
    },
    h('span', { className: 'thumb checker' }, h('img', { src: preview.dataUrl, alt: t('{size}px icon preview', { size: preview.size }) })),
    h('span', { className: 'size', text: `${preview.size}×${preview.size}` }),
    h('span', { className: 'bytes', text: bytes ? formatBytes(bytes) : '' }),
    );
    dom.previewStrip.append(tile);
  });
}

function openPreviewModal(preview) {
  openModal({
    title: t('{size} × {size} icon', { size: preview.size }),
    subtitle: t('Rendered from the current crop, alignment and background settings.'),
    iconName: 'image',
    width: 'narrow',
    body: h('div', { className: 'stack' },
      h('div', { className: 'checker', style: { padding: '18px', display: 'grid', placeItems: 'center', borderRadius: '10px' } },
        h('img', {
          src: preview.dataUrl,
          alt: '',
          style: { width: `${Math.min(192, preview.size * 2)}px`, height: `${Math.min(192, preview.size * 2)}px`, imageRendering: preview.size <= 48 ? 'pixelated' : 'auto' },
        }),
      ),
      h('p', {
        className: 'muted small',
        text: t('This resolution is embedded as a {format} entry.', {
          format: preview.size >= 256 ? t('PNG-compressed') : t('32-bpp BMP'),
        }),
      }),
    ),
    footer: [h('button', { className: 'btn btn-secondary', text: t('Close'), onClick: () => document.querySelector('.modal-close')?.click() })],
  });
}

/* --------------------------------------------------------------- controls */

function renderSizeChips() {
  if (!dom.sizeChips) return;
  clear(dom.sizeChips);
  const standard = STANDARD_SIZES;
  standard.forEach((size) => {
    const selected = sizes.has(size);
    dom.sizeChips.append(h('button', {
      className: `chip ${selected ? 'selected' : ''}`.trim(),
      attrs: { type: 'button', 'aria-pressed': String(selected) },
      onClick: () => toggleSize(size),
    },
    h('span', { className: 'chip-check', html: icon('check', 9) }),
    `${size}px`,
    ));
  });
  const customs = [...sizes].filter((n) => !standard.includes(n)).sort((a, b) => a - b);
  customs.forEach((size) => {
    dom.sizeChips.append(h('span', { className: 'chip selected removable' },
      `${size}px`,
      h('button', {
        className: 'chip-x',
        attrs: { type: 'button', 'aria-label': t('Remove {size}px', { size }) },
        html: icon('x', 10),
        onClick: () => toggleSize(size),
      }),
    ));
  });
  updateExportAvailability();
}

function updateStageToolbar() {
  if (!dom.modeButtons) return;
  for (const [id, button] of dom.modeButtons) {
    button.classList.toggle('active', id === mode);
  }
  dom.cropButton?.classList.toggle('btn-secondary', cropEditing);
  dom.cropButton?.classList.toggle('btn-ghost', !cropEditing);
  const hasSource = Boolean(activeSource()?.source);
  if (dom.cropButton) dom.cropButton.disabled = !hasSource;
  if (dom.resetCropButton) dom.resetCropButton.disabled = !hasSource;
  if (dom.paddingInput) {
    dom.paddingInput.disabled = mode !== 'fit';
    dom.paddingRow?.classList.toggle('muted', mode !== 'fit');
  }
}

function syncControls() {
  if (dom.alignSelect) dom.alignSelect.value = align;
  if (dom.paddingInput) {
    dom.paddingInput.value = String(padding);
    updateRangeFill(dom.paddingInput);
  }
  if (dom.paddingValue) dom.paddingValue.textContent = `${padding}%`;
  if (dom.patternInput) dom.patternInput.value = pattern;
  if (dom.outputInput) dom.outputInput.value = outputDir;
  syncBackgroundControls();
  updateNameExample();
  renderSizeChips();
  updateStageToolbar();
}

function syncBackgroundControls() {
  dom.transparentSwatch?.classList.toggle('selected', transparent);
  dom.colorSwatch?.classList.toggle('selected', !transparent);
  if (dom.colorSwatch) dom.colorSwatch.style.background = bgColor;
}

function updateNameExample() {
  if (!dom.nameExample) return;
  const src = activeSource();
  const example = makeIcoName(src || { name: 'image', path: '' });
  dom.nameExample.textContent = t('Example: {name}{note}', {
    name: example,
    note: sources.length > 1 ? t('  (batch keeps names unique)') : '',
  });
}

function updateRangeFill(input) {
  if (!input) return;
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const value = Number(input.value || 0);
  const percent = max === min ? 0 : ((value - min) / (max - min)) * 100;
  input.style.setProperty('--range-progress', `${percent}%`);
}

function updateExportAvailability() {
  const hasSource = Boolean(activeSource()?.source);
  const hasSizes = sizes.size > 0;
  if (dom.exportActiveBtn) dom.exportActiveBtn.disabled = !hasSource || !hasSizes;
  if (dom.exportAllBtn) dom.exportAllBtn.disabled = !sources.some((s) => s.source) || !hasSizes;
  if (dom.exportPngBtn) dom.exportPngBtn.disabled = !hasSource || !hasSizes;
  if (dom.exportAllBtn) {
    const ready = sources.filter((s) => s.source).length;
    dom.exportAllBtn.lastChild.textContent = sources.length > 1
      ? t('Convert all ({count})', { count: ready })
      : t('Convert all');
  }
}

/* ------------------------------------------------------------------- crop */

function toggleCrop() {
  const src = activeSource();
  if (!src?.source) return;
  cropEditing = !cropEditing;
  if (cropEditing) {
    const crop = normalizeCrop(src.crop);
    if (crop.w > 0.999 && crop.h > 0.999) {
      src.crop = { x: 0.06, y: 0.06, w: 0.88, h: 0.88 };
    }
  }
  renderStage();
  schedulePreview();
}

function resetCrop() {
  const src = activeSource();
  if (!src) return;
  src.crop = { x: 0, y: 0, w: 1, h: 1 };
  cropEditing = false;
  renderStage();
  schedulePreview();
  notify.info(t('Crop reset'), t('The full source image is used.'));
}

function resetOptions() {
  mode = 'fit';
  align = 'center';
  padding = 0;
  transparent = true;
  cropEditing = false;
  sources.forEach((src) => { src.crop = { x: 0, y: 0, w: 1, h: 1 }; });
  syncControls();
  renderStage();
  schedulePreview();
  notify.info(t('Options reset'), t('Fit mode, centered alignment and a transparent background restored.'));
}

/* ------------------------------------------------------------------ sizes */

function toggleSize(size) {
  if (sizes.has(size)) {
    if (sizes.size === 1) {
      notify.warning(t('Keep one size'), t('At least one icon resolution must remain selected.'));
      return;
    }
    sizes.delete(size);
  } else {
    sizes.add(size);
  }
  renderSizeChips();
  updateStageToolbar();
  schedulePreview();
  persistSizes();
}

function addCustomSize() {
  const value = Number(dom.customSizeInput.value);
  if (!Number.isInteger(value) || value < 1 || value > 256) {
    notify.warning(t('Invalid size'), t('Enter a whole number between 1 and 256 pixels.'));
    return;
  }
  if (sizes.has(value)) {
    notify.info(t('Already selected'), t('{size}px is already in the resolution set.', { size: value }));
    return;
  }
  sizes.add(value);
  dom.customSizeInput.value = '';
  renderSizeChips();
  schedulePreview();
  persistSizes();
}

function persistSizes() {
  updateSettings({ icoSizes: [...sizes].sort((a, b) => a - b) }).catch((err) => {
    console.warn('Could not persist icon sizes', err);
  });
}

/* ------------------------------------------------------------------ files */

async function pickImages() {
  if (!mounted) return;
  try {
    const paths = await api.dialogs.openImages();
    if (paths?.length) await addPaths(paths);
  } catch (err) {
    notify.error(t('Could not open file picker'), err.message);
  }
}

async function addPaths(paths) {
  if (addInFlight) return;
  const valid = [...new Set(paths)].filter((p) => ACCEPT.includes(extOf(p)));
  if (!valid.length) {
    notify.warning(t('Unsupported files'), t('Use PNG, JPEG, WebP, BMP, GIF, SVG, TIFF or AVIF images.'));
    return;
  }
  addInFlight = true;
  progress.start(t('Importing images…'), `0 / ${valid.length}`);
  let added = 0;
  try {
    for (let i = 0; i < valid.length; i += 1) {
      if (!mounted) break;
      const filePath = valid[i];
      progress.update(5 + Math.round((i / valid.length) * 90), t('Loading {name}…', { name: basename(filePath) }));
      if (sources.some((s) => s.path && s.path.toLowerCase() === filePath.toLowerCase())) {
        continue;
      }
      try {
        const loaded = await api.images.load(filePath);
        if (!mounted) return;
        const source = await createSource(loaded);
        if (!mounted) return;
        const entry = {
          id: `img-${++seq}`,
          name: source.name,
          path: source.path,
          size: source.size,
          source,
          thumbnail: source.thumbnail,
          crop: { x: 0, y: 0, w: 1, h: 1 },
          status: 'ready',
          error: '',
        };
        sources.push(entry);
        added += 1;
        if (!activeId) activeId = entry.id;
      } catch (err) {
        if (!mounted) return;
        sources.push({
          id: `img-${++seq}`,
          name: basename(filePath),
          path: filePath,
          size: 0,
          source: null,
          thumbnail: '',
          crop: { x: 0, y: 0, w: 1, h: 1 },
          status: 'error',
          error: errorMessage(err),
        });
        notify.error(t('Image could not be loaded'), `${basename(filePath)}: ${errorMessage(err)}`);
      }
    }
  } finally {
    addInFlight = false;
  }
  if (!mounted) return;
  renderSources();
  renderStage();
  updateExportAvailability();
  updateNameExample();
  if (activeId) schedulePreview();
  progress.done(added
    ? t(added === 1 ? '{count} image added' : '{count} images added', { count: added })
    : t('No new images'));
  if (added) setStatusViaApp(t(added === 1 ? '{count} image ready' : '{count} images ready', { count: added }));
}

function selectSource(id) {
  activeId = id;
  renderSources();
  renderStage();
  updateNameExample();
  updateExportAvailability();
  schedulePreview();
}

function removeSource(id) {
  const index = sources.findIndex((s) => s.id === id);
  if (index === -1) return;
  const wasActive = activeId === id;
  sources.splice(index, 1);
  if (wasActive) activeId = sources[Math.min(index, sources.length - 1)]?.id || null;
  renderSources();
  renderStage();
  updateNameExample();
  updateExportAvailability();
  if (activeId) schedulePreview();
  else renderPreviewEmpty();
}

async function clearAll() {
  if (!sources.length) return;
  const { confirmed } = await confirmDialog({
    title: t('Clear all sources?'),
    message: t(sources.length === 1
      ? 'Remove {count} image from the workspace? Files on disk are not deleted.'
      : 'Remove {count} images from the workspace? Files on disk are not deleted.', { count: sources.length }),
    confirmLabel: t('Clear workspace'),
    tone: 'danger',
    iconName: 'trash',
    iconTone: 'warning',
  });
  if (!confirmed) return;
  sources = [];
  activeId = null;
  icoBytes = null;
  cropEditing = false;
  renderSources();
  renderStage();
  renderPreviewEmpty();
  updateNameExample();
  updateExportAvailability();
  notify.info(t('Workspace cleared'), t('No files were deleted from disk.'));
}

function activeSource() {
  return sources.find((s) => s.id === activeId) || null;
}

/* ---------------------------------------------------------------- preview */

async function regenerate() {
  if (!mounted) return;
  const src = activeSource();
  if (!src?.source) {
    icoBytes = null;
    renderPreviewEmpty();
    return;
  }
  if (!sizes.size) {
    icoBytes = null;
    clear(dom.previewStrip);
    dom.previewStrip.append(h('div', { className: 'empty-state', style: { padding: '14px', width: '100%' } },
      h('p', { className: 'empty-text', text: t('Select at least one icon size to generate previews.') }),
    ));
    dom.previewTotal.textContent = t('No sizes');
    return;
  }

  const token = ++previewToken;
  const ordered = [...sizes].sort((a, b) => a - b);
  const opts = currentOptions(src);
  try {
    const previews = renderPreviews(src.source, ordered, opts);
    const bytes = await buildIcoForSource(src.source, ordered, opts);
    if (!mounted || token !== previewToken) return;
    icoBytes = bytes;
    renderPreviewTiles(previews);
    if (dom.previewTotal) dom.previewTotal.textContent = t('{count} sizes · {bytes}', {
      count: ordered.length,
      bytes: formatBytes(bytes.length),
    });
    clear(dom.exportResult);
  } catch (err) {
    if (!mounted || token !== previewToken) return;
    icoBytes = null;
    clear(dom.previewStrip);
    dom.previewStrip.append(h('div', { className: 'empty-state', style: { padding: '14px', width: '100%' } },
      h('p', { className: 'empty-text', text: t('Preview failed: {message}', { message: errorMessage(err) }) }),
    ));
    if (dom.previewTotal) dom.previewTotal.textContent = t('Error');
  }
  updateExportAvailability();
}

function currentOptions(src) {
  return {
    mode,
    align,
    padding,
    background: transparent ? 'transparent' : bgColor,
    crop: normalizeCrop(src?.crop),
  };
}

/* ---------------------------------------------------------------- exports */

function makeName(sourceName, template, size) {
  const date = new Date();
  const stamp = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
  let base = (template || '{name}')
    .replaceAll('{name}', stripExt(sourceName))
    .replaceAll('{date}', stamp)
    .replaceAll('{size}', String(size ?? ''));
  base = base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').trim();
  if (!base) base = stripExt(sourceName) || 'icon';
  return base;
}

function makeIcoName(src) {
  const base = makeName(src?.name || 'icon', pattern);
  return /\.ico$/i.test(base) ? base : `${base}.ico`;
}

function makePngName(src, size) {
  const template = state.settings?.pngNamePattern || '{name}-{size}';
  const base = makeName(src?.name || 'icon', template, size);
  return /\.png$/i.test(base) ? base : `${base}.png`;
}

async function chooseOutputDir() {
  try {
    const picked = await api.dialogs.openDirectory(t('Choose output folder'), outputDir);
    if (!picked) return;
    outputDir = picked;
    dom.outputInput.value = picked;
    persistSettings({ outputDirectory: picked });
    notify.info(t('Output folder updated'), picked);
  } catch (err) {
    notify.error(t('Could not choose folder'), err.message);
  }
}

function persistSettings(patch) {
  updateSettings(patch).catch((err) => console.warn('Settings update failed', err));
}

async function exportActive() {
  const src = activeSource();
  if (!src?.source) {
    notify.warning(t('No image selected'), t('Add an image before exporting.'));
    return;
  }
  if (!sizes.size) {
    notify.warning(t('No sizes selected'), t('Choose at least one icon resolution.'));
    return;
  }
  try {
    const ordered = [...sizes].sort((a, b) => a - b);
    const data = await buildIcoForSource(src.source, ordered, currentOptions(src));
    const defaultName = makeIcoName(src);
    const result = await api.files.saveBytes({
      data,
      defaultName,
      filters: [{ name: t('Windows icon'), extensions: ['ico'] }],
      title: t('Export ICO'),
      defaultDir: outputDir,
    });
    if (result.canceled) return;
    notify.success(t('ICO exported'), t('{name} · {count} resolutions · {bytes}', {
      name: basename(result.path),
      count: ordered.length,
      bytes: formatBytes(result.bytes),
    }));
    renderExportResult([result.path]);
    await addHistory({
      title: basename(result.path),
      message: t('{count} resolutions ({sizes} px) exported from {name}.', {
        count: ordered.length,
        sizes: ordered.join(', '),
        name: src.name,
      }),
      inputPaths: [src.path],
      outputPaths: [result.path],
      details: { sizes: ordered, mode, background: transparent ? 'transparent' : bgColor, bytes: result.bytes },
    });
  } catch (err) {
    notify.error(t('Export failed'), errorMessage(err));
  }
}

async function exportAll() {
  const ready = sources.filter((s) => s.source);
  if (!ready.length) {
    notify.warning(t('Nothing to convert'), t('Add at least one readable image.'));
    return;
  }
  if (!sizes.size) {
    notify.warning(t('No sizes selected'), t('Choose at least one icon resolution.'));
    return;
  }
  if (!outputDir) {
    notify.warning(t('Choose an output folder'), t('Set a destination before batch conversion.'));
    return;
  }

  try {
    progress.start(t('Building icons…'), `0 / ${ready.length}`);
    const ordered = [...sizes].sort((a, b) => a - b);
    const used = new Set();
    const files = [];
    let totalBytes = 0;
    for (let i = 0; i < ready.length; i += 1) {
      if (!mounted) {
        progress.hide();
        return;
      }
      const src = ready[i];
      progress.update(5 + Math.round((i / ready.length) * 70), t('Building {name}…', { name: src.name }));
      const data = await buildIcoForSource(src.source, ordered, currentOptions(src));
      let name = makeIcoName(src);
      if (used.has(name.toLowerCase())) {
        name = name.replace(/\.ico$/i, `-${i + 1}.ico`);
      }
      used.add(name.toLowerCase());
      files.push({ name, data });
      totalBytes += data.length;
    }

    const conflictCheck = await api.files.checkConflicts(outputDir, files.map((f) => f.name));
    let overwrite = false;
    if (conflictCheck.conflicts.length) {
      if (state.settings?.confirmOverwrite !== false) {
        progress.hide();
        const list = conflictCheck.conflicts.slice(0, 6).map((p) => basename(p));
        const { confirmed } = await confirmDialog({
          title: t('Replace existing files?'),
          message: t(conflictCheck.conflicts.length === 1
            ? '{count} file already exist in the output folder.'
            : '{count} files already exist in the output folder.', { count: conflictCheck.conflicts.length }),
          confirmLabel: t('Replace files'),
          tone: 'danger',
          iconName: 'warning',
          iconTone: 'warning',
          details: h('div', { className: 'code-block', text: `${list.join('\n')}${conflictCheck.conflicts.length > 6 ? `\n${t('…and {count} more', { count: conflictCheck.conflicts.length - 6 })}` : ''}` }),
          checkboxLabel: t('I understand these files will be overwritten.'),
          requireCheckbox: true,
        });
        if (!confirmed) return;
        progress.start(t('Writing icons…'), '');
      }
      overwrite = true;
    }

    progress.update(88, t('Writing files…'));
    const result = await api.files.writeBatch(outputDir, files, overwrite);
    ready.forEach((src) => { src.status = 'converted'; });
    renderSources();
    progress.done(t('{count} ICO files written', { count: result.written.length }));
    notify.success(t('Batch conversion complete'), t('{count} icons written to {folder}', {
      count: result.written.length,
      folder: outputDir,
    }));
    renderExportResult(result.written.map((w) => w.path));
    await addHistory({
      title: t('{count} icons · batch', { count: result.written.length }),
      message: t('Converted {count} image(s) to {sizes}-resolution ICO files ({bytes}).', {
        count: ready.length,
        sizes: ordered.length,
        bytes: formatBytes(totalBytes),
      }),
      inputPaths: ready.map((s) => s.path),
      outputPaths: result.written.map((w) => w.path),
      details: { sizes: ordered, mode, background: transparent ? 'transparent' : bgColor, bytes: totalBytes },
    });
  } catch (err) {
    progress.fail(errorMessage(err));
    notify.error(t('Batch conversion failed'), errorMessage(err));
  }
}

async function exportPngs() {
  const src = activeSource();
  if (!src?.source) {
    notify.warning(t('No image selected'), t('Add an image before exporting previews.'));
    return;
  }
  if (!sizes.size) {
    notify.warning(t('No sizes selected'), t('Choose at least one icon resolution.'));
    return;
  }
  try {
    progress.start(t('Rendering PNG previews…'));
    const ordered = [...sizes].sort((a, b) => a - b);
    const files = await buildPngSet(src.source, ordered, currentOptions(src));
    progress.update(70, t('Preparing files…'));
    const named = files.map((file) => ({ name: makePngName(src, file.size), data: file.png }));
    const conflictCheck = await api.files.checkConflicts(outputDir, named.map((f) => f.name));
    let overwrite = false;
    if (conflictCheck.conflicts.length) {
      if (state.settings?.confirmOverwrite !== false) {
        progress.hide();
        const { confirmed } = await confirmDialog({
          title: t('Replace existing PNGs?'),
          message: t('{count} PNG file(s) already exist in the output folder.', { count: conflictCheck.conflicts.length }),
          confirmLabel: t('Replace files'),
          tone: 'danger',
          iconName: 'warning',
          iconTone: 'warning',
          checkboxLabel: t('I understand these files will be overwritten.'),
          requireCheckbox: true,
        });
        if (!confirmed) return;
        progress.start(t('Writing PNG previews…'), '');
      }
      overwrite = true;
    }
    const result = await api.files.writeBatch(outputDir, named, overwrite);
    progress.done(t('{count} PNG files written', { count: result.written.length }));
    notify.success(t('PNG previews exported'), t('{count} files written to {folder}', {
      count: result.written.length,
      folder: outputDir,
    }));
    renderExportResult(result.written.map((w) => w.path));
    await addHistory({
      title: t('{count} PNG previews', { count: result.written.length }),
      message: t('Exported {count} PNG resolutions from {name}.', {
        count: ordered.length,
        name: src.name,
      }),
      inputPaths: [src.path],
      outputPaths: result.written.map((w) => w.path),
      details: { sizes: ordered, mode },
    });
  } catch (err) {
    progress.fail(errorMessage(err));
    notify.error(t('PNG export failed'), errorMessage(err));
  }
}

function renderExportResult(paths) {
  if (!dom.exportResult || !paths?.length) return;
  clear(dom.exportResult);
  dom.exportResult.append(h('div', { className: 'result-card', style: { marginTop: '4px' } },
    h('span', { className: 'result-icon', html: icon('check', 16) }),
    h('div', { className: 'flex-1', style: { minWidth: 0 } },
      h('div', { className: 'result-title', text: t('Saved successfully') }),
      h('div', { className: 'result-text', text: paths.length === 1
        ? basename(paths[0])
        : t('{count} files · {name}', { count: paths.length, name: basename(paths[0]) }) }),
      h('div', { className: 'row', style: { marginTop: '7px' } },
        h('button', {
          className: 'btn btn-sm btn-secondary',
          onClick: () => api.files.reveal(paths[0]).catch((err) => notify.error(t('Could not open folder'), err.message)),
        }, h('span', { html: icon('folder', 13) }), t('Open folder')),
        h('button', {
          className: 'btn btn-sm btn-ghost',
          onClick: () => navigateToHistory(),
        }, t('View history')),
      ),
    ),
  ));
}

async function addHistory(payload) {
  try {
    await api.history.add({
      module: 'ico',
      action: payload.action || t('Exported ICO'),
      status: 'success',
      ...payload,
    });
    refreshHistoryStats();
  } catch (err) {
    console.warn('History entry failed', err);
  }
}

function navigateToHistory() {
  location.hash = '#/history';
}

function setStatusViaApp(text) {
  const el = document.getElementById('status-text');
  if (el) el.textContent = text;
}

function extOf(filePath) {
  const base = basename(filePath).toLowerCase();
  const index = base.lastIndexOf('.');
  return index === -1 ? '' : base.slice(index);
}
