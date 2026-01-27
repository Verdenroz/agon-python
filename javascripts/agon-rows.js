/**
 * AGONRows Format Encoder - Pure JavaScript Implementation
 *
 * Faithful port of crates/agon-core/src/formats/rows.rs
 * Matches Rust implementation exactly for use in browser playground.
 */

(function() {
'use strict';

const DEFAULT_DELIMITER = '\t';
const INDENT = '  ';

// Number regex pattern (matches Rust regex)
const NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

// ============================================================================
// Encoding helpers
// ============================================================================

/**
 * Check if a string needs to be quoted
 * Matches Rust needs_quote() logic exactly (lines 90-112)
 */
function needsQuote(s, delimiter) {
  if (s === '' || s.length === 0) {
    return true;
  }

  // Leading/trailing whitespace
  if (s.trim() !== s) {
    return true;
  }

  // Contains delimiter
  if (s.includes(delimiter)) {
    return true;
  }

  // Contains special characters
  if (s.includes('\n') || s.includes('\r') || s.includes('\\') || s.includes('"')) {
    return true;
  }

  // Special prefixes
  const first = s.charAt(0);
  if (first === '@' || first === '#' || first === '-') {
    return true;
  }

  // Looks like primitive keyword
  const lower = s.toLowerCase();
  if (lower === 'true' || lower === 'false' || lower === 'null') {
    return true;
  }

  // Looks like number
  return NUMBER_RE.test(s);
}

/**
 * Quote a string with proper escaping
 * Matches Rust quote_string() logic (lines 114-122)
 */
function quoteString(s) {
  const escaped = s
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
  return `"${escaped}"`;
}

/**
 * Encode a primitive value
 * Matches Rust encode_primitive() logic (lines 150-164)
 */
function encodePrimitive(val, delimiter) {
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
    if (needsQuote(val, delimiter)) {
      return quoteString(val);
    }
    return val;
  }

  // Fallback: JSON stringify
  return JSON.stringify(val);
}

/**
 * Check if array is uniform (all objects with only primitive values)
 * Matches Rust is_uniform_array() logic (lines 214-248)
 *
 * CRITICAL: Returns (isUniform, fieldNames)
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

  // Check all values are primitives (CRITICAL: matches Rust lines 224-232)
  for (const obj of arr) {
    for (const v of Object.values(obj)) {
      if (typeof v === 'object' && v !== null) {
        // v is an object or array - not uniform
        return [false, []];
      }
    }
  }

  // Collect keys in order (Rust lines 236-245)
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
 * Check if array contains only primitives
 * Matches Rust is_primitive_array() logic (lines 250-252)
 */
function isPrimitiveArray(arr) {
  return arr.every(v => {
    if (typeof v === 'object' && v !== null) {
      return false; // object or array
    }
    return true; // primitive
  });
}

/**
 * Encode an array
 * Matches Rust encode_array() logic (lines 281-365)
 */
function encodeArray(arr, lines, depth, delimiter, name) {
  const indent = INDENT.repeat(depth);

  // Empty array
  if (arr.length === 0) {
    if (name) {
      lines.push(`${indent}${name}[0]:`);
    } else {
      lines.push(`${indent}[0]:`);
    }
    return;
  }

  // Check for uniform objects (tabular format)
  const [isUniform, fields] = isUniformArray(arr);
  if (isUniform && fields.length > 0) {
    const header = fields.join(delimiter);
    if (name) {
      lines.push(`${indent}${name}[${arr.length}]{${header}}`);
    } else {
      lines.push(`${indent}[${arr.length}]{${header}}`);
    }

    // Encode rows
    for (const obj of arr) {
      const row = fields.map(f => {
        const val = obj[f];
        return val !== undefined ? encodePrimitive(val, delimiter) : '';
      });
      lines.push(`${indent}${row.join(delimiter)}`);
    }
    return;
  }

  // Primitive array (inline format)
  if (isPrimitiveArray(arr)) {
    const values = arr.map(v => encodePrimitive(v, delimiter));
    if (name) {
      lines.push(`${indent}${name}[${arr.length}]: ${values.join(delimiter)}`);
    } else {
      lines.push(`${indent}[${arr.length}]: ${values.join(delimiter)}`);
    }
    return;
  }

  // Mixed/nested array (list format)
  if (name) {
    lines.push(`${indent}${name}[${arr.length}]:`);
  } else {
    lines.push(`${indent}[${arr.length}]:`);
  }

  for (const item of arr) {
    if (typeof item === 'object' && item !== null && !Array.isArray(item)) {
      encodeListItemObject(item, lines, depth + 1, delimiter);
    } else {
      lines.push(`${indent}  - ${encodePrimitive(item, delimiter)}`);
    }
  }
}

/**
 * Encode a list item object (YAML-style with - prefix)
 * Matches Rust encode_list_item_object() logic (lines 367-414)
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
          lines.push(`${indent}    ${nk}: ${encodePrimitive(nv, delimiter)}`);
        }
      }
    } else if (Array.isArray(v)) {
      // Array
      lines.push(`${prefix}${k}:`);
      encodeValue(v, lines, depth + 2, delimiter, null);
    } else {
      // Primitive
      lines.push(`${prefix}${k}: ${encodePrimitive(v, delimiter)}`);
    }
  }
}

/**
 * Encode an object
 * Matches Rust encode_object() logic (lines 416-448)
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
      lines.push(`${actualIndent}${k}: ${encodePrimitive(v, delimiter)}`);
    }
  }
}

/**
 * Encode a value (dispatcher)
 * Matches Rust encode_value() logic (lines 254-279)
 */
function encodeValue(val, lines, depth, delimiter, name) {
  const indent = INDENT.repeat(depth);

  // Primitives
  if (val === null || val === undefined ||
      typeof val === 'boolean' ||
      typeof val === 'number' ||
      typeof val === 'string') {
    const encoded = encodePrimitive(val, delimiter);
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
 * Encode data to AGONRows format
 * Matches Rust encode() function (lines 30-43)
 *
 * @param {*} data - JSON-serializable data
 * @param {boolean} includeHeader - Whether to include @AGON rows header
 * @returns {string} Encoded AGONRows string
 */
function encode(data, includeHeader = false) {
  const lines = [];
  const delimiter = DEFAULT_DELIMITER;

  if (includeHeader) {
    lines.push('@AGON rows');
    lines.push('');
  }

  encodeValue(data, lines, 0, delimiter, null);

  return lines.join('\n');
}

// Export for browser and Node.js
if (typeof window !== 'undefined') {
  window.AGONRows = { encode };
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { encode };
}

})(); // End IIFE
