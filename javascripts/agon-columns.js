/**
 * AGONColumns Format Encoder - Pure JavaScript Implementation
 *
 * Faithful port of crates/agon-core/src/formats/columns.rs
 * Matches Rust implementation exactly for use in browser playground.
 */

(function() {
'use strict';

const DEFAULT_DELIMITER = '\t';
const INDENT = '  ';

// ============================================================================
// Encoding helpers
// ============================================================================

/**
 * Check if a string needs quoting to preserve its type
 * Matches Rust needs_quote() logic (lines 95-127)
 */
function needsQuote(s) {
  if (s === '' || s.length === 0) {
    return true;
  }

  // Leading/trailing whitespace
  if (s.trim() !== s) {
    return true;
  }

  // Delimiter and special chars
  if (s.includes('\t') || s.includes('\n') || s.includes('\\') || s.includes('"')) {
    return true;
  }

  // Tree drawing chars at start (CRITICAL for columns format)
  const first = s.charAt(0);
  if (first === '├' || first === '└' || first === '|' ||
      first === '@' || first === '#' || first === '-') {
    return true;
  }

  // Boolean/null keywords
  const lower = s.toLowerCase();
  if (lower === 'true' || lower === 'false' || lower === 'null') {
    return true;
  }

  // Looks like a number - needs quoting to preserve string type
  const asInt = parseInt(s, 10);
  const asFloat = parseFloat(s);
  if ((!isNaN(asInt) && String(asInt) === s) ||
      (!isNaN(asFloat) && String(asFloat) === s)) {
    return true;
  }

  return false;
}

/**
 * Format a primitive value with quoting if needed
 * Matches Rust format_primitive() logic (lines 71-92)
 */
function formatPrimitive(val) {
  if (val === null || val === undefined) {
    return 'null';
  }

  if (typeof val === 'boolean') {
    return val ? 'true' : 'false';
  }

  if (typeof val === 'number') {
    return String(val);
  }

  if (typeof val === 'string') {
    if (needsQuote(val)) {
      // Quote and escape
      const escaped = val
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\n/g, '\\n')
        .replace(/\t/g, '\\t');
      return `"${escaped}"`;
    }
    return val;
  }

  // Fallback: JSON stringify
  return JSON.stringify(val);
}

/**
 * Check if array is uniform (all objects with only primitive values)
 * Matches Rust is_uniform_array() logic (lines 180-213)
 *
 * CRITICAL: Same as rows.rs
 * - All items must be objects
 * - All values in those objects must be primitives (not objects or arrays)
 * - Field names are collected in order (not sorted!)
 */
function isUniformArray(arr) {
  if (!Array.isArray(arr) || arr.length === 0) {
    return [false, []];
  }

  // Check all are objects
  if (!arr.every(item => typeof item === 'object' && item !== null && !Array.isArray(item))) {
    return [false, []];
  }

  // Check all values are primitives (Rust lines 189-198)
  for (const obj of arr) {
    for (const v of Object.values(obj)) {
      if (typeof v === 'object' && v !== null) {
        // v is an object or array - not uniform
        return [false, []];
      }
    }
  }

  // Collect keys in order (Rust lines 200-210)
  const keyOrder = [];
  for (const obj of arr) {
    for (const k of Object.keys(obj)) {
      if (!keyOrder.includes(k)) {
        keyOrder.push(k);
      }
    }
  }

  return [true, keyOrder];
}

/**
 * Encode an array
 * Matches Rust encode_array() logic (lines 242-333)
 */
function encodeArray(arr, lines, depth, delimiter, name) {
  const indent = INDENT.repeat(depth);

  // Empty array
  if (arr.length === 0) {
    if (name) {
      lines.push(`${indent}${name}[0]`);
    } else {
      lines.push(`${indent}[0]`);
    }
    return;
  }

  // Check for uniform objects (columnar format)
  const [isUniform, fields] = isUniformArray(arr);
  if (isUniform && fields.length > 0) {
    // Columnar header
    if (name) {
      lines.push(`${indent}${name}[${arr.length}]`);
    } else {
      lines.push(`${indent}[${arr.length}]`);
    }

    // Output each field as a column (CRITICAL: transpose!)
    const totalFields = fields.length;
    for (let i = 0; i < fields.length; i++) {
      const field = fields[i];

      // Get all values for this field across all items
      const values = arr.map(obj => {
        const val = obj[field];
        return val !== undefined ? formatPrimitive(val) : '';
      });

      // Tree character: ├ for non-last, └ for last
      const prefix = (i === totalFields - 1) ? '└' : '├';
      lines.push(`${indent}${prefix} ${field}: ${values.join(delimiter)}`);
    }
    return;
  }

  // Primitive array (inline format)
  if (arr.every(v => typeof v !== 'object' || v === null)) {
    const values = arr.map(v => formatPrimitive(v));
    if (name) {
      lines.push(`${indent}${name}[${arr.length}]: ${values.join(delimiter)}`);
    } else {
      lines.push(`${indent}[${arr.length}]: ${values.join(delimiter)}`);
    }
    return;
  }

  // Mixed/nested - use list item format
  if (name) {
    lines.push(`${indent}${name}[${arr.length}]:`);
  } else {
    lines.push(`${indent}[${arr.length}]:`);
  }

  for (const item of arr) {
    if (typeof item === 'object' && item !== null && !Array.isArray(item)) {
      encodeListItemObject(item, lines, depth + 1, delimiter);
    } else {
      lines.push(`${indent}  - ${formatPrimitive(item)}`);
    }
  }
}

/**
 * Encode a list item object (YAML-style with - prefix)
 * Matches Rust encode_list_item_object() logic (lines 336-376)
 */
function encodeListItemObject(obj, lines, depth, delimiter) {
  const indent = INDENT.repeat(depth);
  let first = true;

  for (const [k, v] of Object.entries(obj)) {
    const prefix = first ? `${indent}- ` : `${indent}  `;
    first = false;

    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      // Nested object
      lines.push(`${prefix}${k}:`);
      for (const [nk, nv] of Object.entries(v)) {
        if (typeof nv === 'object' && nv !== null) {
          encodeValue(nv, lines, depth + 2, delimiter, nk);
        } else {
          lines.push(`${indent}    ${nk}: ${formatPrimitive(nv)}`);
        }
      }
    } else if (Array.isArray(v)) {
      // Array
      lines.push(`${prefix}${k}:`);
      encodeArray(v, lines, depth + 2, delimiter, null);
    } else {
      // Primitive
      lines.push(`${prefix}${k}: ${formatPrimitive(v)}`);
    }
  }
}

/**
 * Encode an object
 * Matches Rust encode_object() logic (lines 378-405)
 */
function encodeObject(obj, lines, depth, delimiter, name) {
  const indent = INDENT.repeat(depth);
  let actualDepth = depth;

  if (name) {
    lines.push(`${indent}${name}:`);
    actualDepth += 1;
  }

  const actualIndent = INDENT.repeat(actualDepth);

  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'object' && v !== null) {
      // Object or array - recurse
      encodeValue(v, lines, actualDepth, delimiter, k);
    } else {
      // Primitive
      lines.push(`${actualIndent}${k}: ${formatPrimitive(v)}`);
    }
  }
}

/**
 * Encode a value (dispatcher)
 * Matches Rust encode_value() logic (lines 215-240)
 */
function encodeValue(val, lines, depth, delimiter, name) {
  const indent = INDENT.repeat(depth);

  // Primitives
  if (val === null || val === undefined ||
      typeof val === 'boolean' ||
      typeof val === 'number' ||
      typeof val === 'string') {
    const encoded = formatPrimitive(val);
    if (name) {
      lines.push(`${indent}${name}: ${encoded}`);
    } else {
      lines.push(`${indent}${encoded}`);
    }
    return;
  }

  // Array
  if (Array.isArray(val)) {
    encodeArray(val, lines, depth, delimiter, name);
    return;
  }

  // Object
  if (typeof val === 'object' && val !== null) {
    encodeObject(val, lines, depth, delimiter, name);
    return;
  }
}

/**
 * Encode data to AGONColumns format
 * Matches Rust encode() function (lines 20-33)
 *
 * @param {*} data - JSON-serializable data
 * @param {boolean} includeHeader - Whether to include @AGON columns header
 * @returns {string} Encoded AGONColumns string
 */
function encode(data, includeHeader = false) {
  const lines = [];
  const delimiter = DEFAULT_DELIMITER;

  if (includeHeader) {
    lines.push('@AGON columns');
    lines.push('');
  }

  encodeValue(data, lines, 0, delimiter, null);

  return lines.join('\n');
}

// Export for browser and Node.js
if (typeof window !== 'undefined') {
  window.AGONColumns = { encode };
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { encode };
}

})(); // End IIFE
