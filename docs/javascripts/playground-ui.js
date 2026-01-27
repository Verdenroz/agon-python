/**
 * AGON Playground UI
 *
 * Interactive UI using pure JavaScript AGON encoders that faithfully
 * match the Rust implementation.
 */

// Example files to load (absolute paths from site root)
const EXAMPLES = {
  'toon': {
    name: 'Hiking Data (Rows wins)',
    file: '/data/toon.json',
  },
  'quote': {
    name: 'Stock Quote (Columns wins)',
    file: '/data/quote.json',
  },
  'gainers': {
    name: 'Market Gainers (Struct wins)',
    file: '/data/gainers.json',
  },
};

// State
let monacoEditor = null;
let currentTab = 'rows';
let encodedResults = {};
let tokenCounts = {};
let chart = null;
let tiktokenReady = false;
let updateTimeout = null;

/**
 * Initialize Monaco Editor
 */
async function initMonaco() {
  // Load Monaco from CDN
  const script = document.createElement('script');
  script.src = 'https://cdn.jsdelivr.net/npm/monaco-editor@0.45.0/min/vs/loader.js';

  return new Promise((resolve, reject) => {
    script.onload = () => {
      window.require.config({
        paths: { vs: 'https://cdn.jsdelivr.net/npm/monaco-editor@0.45.0/min/vs' }
      });

      window.require(['vs/editor/editor.main'], () => {
        const container = document.getElementById('json-editor');
        if (!container) {
          reject(new Error('Editor container not found'));
          return;
        }

        // Detect theme
        const isDark = document.body.getAttribute('data-md-color-scheme') === 'slate' ||
                       window.matchMedia('(prefers-color-scheme: dark)').matches;

        monacoEditor = monaco.editor.create(container, {
          value: '{\n  "loading": "Please wait..."\n}',
          language: 'json',
          theme: isDark ? 'vs-dark' : 'vs',
          automaticLayout: true,
          minimap: { enabled: false },
          fontSize: 14,
          lineNumbers: 'on',
          scrollBeyondLastLine: false,
          wordWrap: 'on',
          tabSize: 2,
        });

        // Listen for content changes
        monacoEditor.onDidChangeModelContent(() => {
          scheduleUpdate();
        });

        // Listen for theme changes
        const observer = new MutationObserver((mutations) => {
          for (const mutation of mutations) {
            if (mutation.attributeName === 'data-md-color-scheme') {
              const isDark = document.body.getAttribute('data-md-color-scheme') === 'slate';
              monaco.editor.setTheme(isDark ? 'vs-dark' : 'vs');
            }
          }
        });
        observer.observe(document.body, { attributes: true });

        resolve(monacoEditor);
      });
    };
    script.onerror = reject;
    document.head.appendChild(script);
  });
}

/**
 * Schedule an update (debounced)
 */
function scheduleUpdate() {
  if (updateTimeout) {
    clearTimeout(updateTimeout);
  }
  updateTimeout = setTimeout(() => {
    updateEncodings();
  }, 300);
}

/**
 * Get current JSON data from editor
 */
function getEditorData() {
  try {
    const text = monacoEditor.getValue();
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

/**
 * Coerce data to match benchmark behavior (extract quotes/candles/etc)
 */
function coerceRecords(obj, filename = 'input.json') {
  // If already list of dicts, use it as-is
  if (Array.isArray(obj) && obj.every(x => typeof x === 'object' && x !== null && !Array.isArray(x))) {
    return {
      data: obj,
      label: filename,
      recordCount: obj.length
    };
  }

  if (typeof obj === 'object' && obj !== null && !Array.isArray(obj)) {
    // Check for known record-list keys (in priority order)
    const knownKeys = ['candles', 'quotes', 'records', 'items', 'data'];
    for (const key of knownKeys) {
      const val = obj[key];
      if (Array.isArray(val) && (val.length === 0 || val.every(x => typeof x === 'object' && x !== null && !Array.isArray(x)))) {
        return {
          data: val,
          label: `${filename}:${key}`,
          recordCount: val.length
        };
      }
    }

    // If dict contains nested structures (arrays/objects), encode it directly
    const hasNested = Object.values(obj).some(v =>
      typeof v === 'object' && v !== null
    );
    if (hasNested) {
      return {
        data: obj,
        label: filename,
        recordCount: 1
      };
    }

    // Simple flat dict - wrap as single record
    return {
      data: [obj],
      label: filename,
      recordCount: 1
    };
  }

  throw new TypeError(`Unsupported data shape for ${filename}: ${typeof obj}`);
}

/**
 * Update all encodings using JavaScript AGON encoders
 */
async function updateEncodings() {
  const rawData = getEditorData();

  if (rawData === null) {
    showError('Invalid JSON');
    return;
  }

  hideError();

  // Coerce data to match benchmark behavior
  let coerced;
  try {
    coerced = coerceRecords(rawData);
  } catch (e) {
    showError(`Data coercion failed: ${e.message}`);
    return;
  }

  const data = coerced.data;

  try {
    // Encode with all formats using JS AGON encoders
    const jsonCompact = JSON.stringify(data);
    const rowsResult = window.AGONRows.encode(data, false);
    const columnsResult = window.AGONColumns.encode(data, false);
    const structResult = window.AGONStruct.encode(data, false);

    encodedResults = {
      json: JSON.stringify(data, null, 2),
      jsonCompact: jsonCompact,
      rows: rowsResult,
      columns: columnsResult,
      struct: structResult,
    };

    updateOutput();

    // Count tokens (async for accurate counting if tiktoken ready)
    if (tiktokenReady && window.AGONPlayground && window.AGONPlayground.countTokens) {
      tokenCounts = {
        json: await window.AGONPlayground.countTokens(encodedResults.jsonCompact),
        rows: await window.AGONPlayground.countTokens(encodedResults.rows),
        columns: await window.AGONPlayground.countTokens(encodedResults.columns),
        struct: await window.AGONPlayground.countTokens(encodedResults.struct),
      };
    } else {
      // Use estimation (simple char count / 4)
      tokenCounts = {
        json: Math.ceil(encodedResults.jsonCompact.length / 4),
        rows: Math.ceil(encodedResults.rows.length / 4),
        columns: Math.ceil(encodedResults.columns.length / 4),
        struct: Math.ceil(encodedResults.struct.length / 4),
      };
    }

    updateChart();
    updateBestFormat();
    updateDataLabel(coerced.label, coerced.recordCount);

  } catch (e) {
    showError(`Encoding failed: ${e.message}`);
  }
}

/**
 * Update data label display
 */
function updateDataLabel(label, recordCount) {
  let labelEl = document.getElementById('data-label');
  if (!labelEl) {
    // Create label element if it doesn't exist
    const header = document.querySelector('.playground-input-header');
    if (!header) return;

    labelEl = document.createElement('span');
    labelEl.id = 'data-label';
    labelEl.style.fontSize = '0.9em';
    labelEl.style.color = '#888';
    labelEl.style.marginLeft = '10px';
    header.appendChild(labelEl);
  }

  // Show label if it includes a colon (means it extracted a sub-key like "gainers:quotes")
  if (label.includes(':')) {
    labelEl.textContent = `(${label} • ${recordCount} records)`;
    labelEl.style.display = 'inline';
  } else {
    labelEl.style.display = 'none';
  }
}

/**
 * Update the output panel based on current tab
 */
function updateOutput() {
  const outputEl = document.getElementById('encoded-output');
  if (!outputEl) return;

  let content = '';
  switch (currentTab) {
    case 'json':
      content = encodedResults.json || '';
      break;
    case 'rows':
      content = encodedResults.rows || '';
      break;
    case 'columns':
      content = encodedResults.columns || '';
      break;
    case 'struct':
      content = encodedResults.struct || '';
      break;
  }

  outputEl.textContent = content;
}

/**
 * Switch output tab
 */
function switchTab(tab) {
  currentTab = tab;

  // Update tab buttons
  document.querySelectorAll('.playground-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });

  updateOutput();
}

/**
 * Update the token comparison chart
 */
function updateChart() {
  const ctx = document.getElementById('token-chart');
  if (!ctx) return;

  const data = {
    labels: ['JSON', 'Rows', 'Columns', 'Struct'],
    datasets: [{
      label: 'Tokens',
      data: [
        tokenCounts.json,
        tokenCounts.rows,
        tokenCounts.columns,
        tokenCounts.struct,
      ],
      backgroundColor: [
        'rgba(64, 53, 53, 0.7)',
        'rgba(0, 102, 204, 0.7)',
        'rgba(51, 153, 255, 0.7)',
        'rgba(0, 200, 83, 0.7)',
      ],
      borderColor: [
        '#403535',
        '#0066CC',
        '#3399FF',
        '#00C853',
      ],
      borderWidth: 2,
    }],
  };

  const options = {
    indexAxis: 'y',
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: false,
      },
      tooltip: {
        callbacks: {
          label: (context) => {
            const tokens = context.parsed.x;
            const format = context.label;
            const jsonTokens = tokenCounts.json || 0;

            if (format === 'JSON') {
              return `${tokens} tokens (baseline)`;
            }

            if (!jsonTokens || jsonTokens <= 0 || !tokens) {
              return `${tokens} tokens`;
            }

            const diff = jsonTokens - tokens;
            const percentChange = (diff / jsonTokens * 100).toFixed(1);
            const sign = percentChange >= 0 ? '+' : '';
            return `${tokens} tokens (${sign}${percentChange}% vs JSON)`;
          },
        },
      },
    },
    scales: {
      x: {
        beginAtZero: true,
        title: {
          display: true,
          text: 'Token Count',
          color: '#777',
        },
        ticks: {
          color: '#777',
        },
      },
      y: {
        ticks: {
          color: '#777',
        },
      },
    },
  };

  if (chart) {
    chart.data = data;
    chart.options = options;
    chart.update();
  } else {
    chart = new Chart(ctx, {
      type: 'bar',
      data,
      options,
    });
  }
}

/**
 * Update best format indicator
 */
function updateBestFormat() {
  const indicator = document.getElementById('best-format');
  if (!indicator) return;

  const jsonTokens = tokenCounts.json || 0;
  let bestFormat = 'json';
  let bestTokens = jsonTokens;
  const minSavings = 0.10;

  for (const [format, tokens] of Object.entries(tokenCounts)) {
    if (format === 'json') continue;

    const savings = (jsonTokens - tokens) / jsonTokens;
    if (savings >= minSavings && tokens < bestTokens) {
      bestFormat = format;
      bestTokens = tokens;
    }
  }

  // Guard against division by zero
  let savingsDisplay = '';
  if (jsonTokens > 0 && bestFormat !== 'json') {
    const savings = ((jsonTokens - bestTokens) / jsonTokens * 100).toFixed(1);
    const sign = savings >= 0 ? '+' : '';
    savingsDisplay = `<span class="best-format-savings">(${sign}${savings}% vs JSON)</span>`;
  }

  const formatNames = {
    json: 'JSON',
    rows: 'AGONRows',
    columns: 'AGONColumns',
    struct: 'AGONStruct',
  };

  indicator.innerHTML = `
    <span class="best-format-label">Auto selects:</span>
    <span class="best-format-name">${formatNames[bestFormat]}</span>
    ${savingsDisplay}
  `;

  // Highlight the winning tab
  document.querySelectorAll('.playground-tab').forEach(btn => {
    btn.classList.toggle('best', btn.dataset.tab === bestFormat);
  });
}

/**
 * Load example data from file
 */
async function loadExample(exampleKey) {
  if (!monacoEditor) return;

  // Handle custom/empty option
  if (exampleKey === 'custom') {
    monacoEditor.setValue('{\n  \n}');
    return;
  }

  const example = EXAMPLES[exampleKey];
  if (!example) return;

  try {
    const response = await fetch(example.file);
    const data = await response.json();
    monacoEditor.setValue(JSON.stringify(data, null, 2));
  } catch (e) {
    showError('Failed to load example data');
  }
}

/**
 * Show error message
 */
function showError(message) {
  const errorEl = document.getElementById('playground-error');
  if (errorEl) {
    errorEl.textContent = message;
    errorEl.style.display = 'block';
    errorEl.style.backgroundColor = '#ffebee';
    errorEl.style.color = '#c62828';
  }

  const outputEl = document.getElementById('encoded-output');
  if (outputEl) {
    outputEl.textContent = '';
  }
}

/**
 * Hide error message
 */
function hideError() {
  const errorEl = document.getElementById('playground-error');
  if (errorEl) {
    errorEl.style.display = 'none';
  }
}

/**
 * Copy output to clipboard
 */
async function copyOutput() {
  let content = '';
  switch (currentTab) {
    case 'json':
      content = encodedResults.jsonCompact || '';
      break;
    case 'rows':
      content = encodedResults.rows || '';
      break;
    case 'columns':
      content = encodedResults.columns || '';
      break;
    case 'struct':
      content = encodedResults.struct || '';
      break;
  }

  try {
    await navigator.clipboard.writeText(content);

    const btn = document.getElementById('copy-btn');
    if (btn) {
      const originalText = btn.textContent;
      btn.textContent = 'Copied!';
      setTimeout(() => {
        btn.textContent = originalText;
      }, 1500);
    }
  } catch (e) {
    // Copy failed silently
  }
}

/**
 * Initialize the playground
 */
async function initPlayground() {
  // Check if we're on the playground page
  const container = document.getElementById('agon-playground');
  if (!container) return;

  try {
    // Initialize Monaco editor
    await initMonaco();

    // Set up tab buttons
    document.querySelectorAll('.playground-tab').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Set up example selector
    const exampleSelect = document.getElementById('example-select');
    if (exampleSelect) {
      exampleSelect.addEventListener('change', (e) => {
        if (e.target.value) {
          loadExample(e.target.value);
        }
      });
    }

    // Set up copy button
    const copyBtn = document.getElementById('copy-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', copyOutput);
    }

    // Load default example
    await loadExample('toon');

    // Initialize tiktoken in background (if available)
    if (window.AGONPlayground && window.AGONPlayground.initTiktoken) {
      window.AGONPlayground.initTiktoken().then(() => {
        tiktokenReady = true;
        updateEncodings();
      }).catch(() => {
        // Tiktoken not available, using estimation
      });
    }

  } catch (e) {
    showError('Failed to initialize playground. Please refresh the page.');
  }
}

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', initPlayground);
